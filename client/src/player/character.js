// Personnage procédural articulé et habillé (voir body.js pour la géométrie, anim.js pour les poses, atlas.js pour
// les matières). Un seul SkinnedMesh par personnage (1 draw call), matériau et atlas partagés par tous, couleurs
// par sommet. Deux niveaux de détail (complet / simplifié) partagent le même squelette ; le passage est automatique
// selon la distance à la caméra (ctx.camera) sauf si { lod: true | false } est imposé.
// Utilisé pour le joueur local, les joueurs distants (net) et les piétons (traffic).
//
// Missions d'agent (lot A) — couche de visée, posée PAR-DESSUS l'animation en cours, quelle qu'elle soit :
//   setAim({ w, pitch, twist, two, move: {fwd, side}, hold, long, reload })
//     w 0..1 bras en visée ; pitch rad, POSITIF = VERS LE HAUT (donc −rig.pitch) ; twist rad ; two = deux mains ;
//     move = direction de marche dans le repère du corps (les jambes tournent, on recule phase inversée) ; null = marche normale ;
//     hold 0..1 outil tenu à la taille quand w = 0 (absent : égal à w) ; long 0..1 outil long, tenu contre l'épaule ;
//     reload 0..1 geste de recharge en cours, −1 = aucun. Champs absents : inchangés. Lissages faits ici.
//     tool = 'pichenette' | 'epuisette' | 'barbouilleur' : les deux mains s'orientent et se ferment sur les poignées de l'outil
//     (GRIPS, shared/arms.js), et la gauche tourne la clé pendant la recharge ; sans tool, la main droite se ferme simplement.
//   toolTurn : quaternion, bascule de l'outil dans la main pendant la recharge (à multiplier à droite par l'appelant).
//   recoil(k) recul des bras ; flinch(lx, lz, k) sursaut ; stand() debout tout de suite ; setFade(k) fondu tramé (caméra proche).
//   aimWeight : poids lissé 0..1. L'OBJET EN MAIN s'attache à bones[BONE.HR] ; milieu du poing fermé : HOLD (armsmodels.js, seat) ;
//   (0, −PALM, 0) : milieu de la main ouverte.
//   Poses : aim, aimwalk, crouch, crouchwalk (rise 0..1 : buste relevé), roll (back: true = en arrière), surrender, snore, wipe.
import * as THREE from 'three';
import { makeLook } from './look.js';
import { buildBody, BONE, NB, BONE_PARENT, SHOULDER_Y, ELBOW_Y, WRIST_Y } from './body.js';
import { getAtlas, setAtlasScale } from './atlas.js';
import { HEAD_SCALE, NCOL } from './rig.js';
import { extendPalette } from './palette.js';
import { POSES, ANIMS, PN, DX, DY, DZ, phaseRate, SIT_ROOT_Y, liePose } from './anim.js';
import { tuneGait, createGaze, gazeUpdate, gazeApply, lidCurve, nextBlink, BLINK_SEC } from './gait.js';
import { Ragdoll } from './ragdoll.js';
import { createSail } from './wing.js';
import { GRIPS, windOf, wristOf } from '@shared/arms.js';

export { SIT_ROOT_Y };
export const CHARACTER_ANIMS = ANIMS;
const REF_HEIGHT = 1.78;
const LOD_FAR = 34, LOD_NEAR = 28;
/** seuil (m/s) entre simple déséquilibre et chute : ~8 km/h */
export const KNOCK_SPEED = 2.2; // m (hystérésis)
const PAL = ['skin', 'top', 'bottom', 'shoes', 'hair', 'bag', 'inner', null, 'sole', null, 'scarf', 'legs', 'hat', 'belt', null, null, null, null];

/** Distance (m, squelette de référence) du poignet au creux de la paume : point de tenue d'un outil dans bones[BONE.HR]. */
export const PALM = 0.075;
/** Milieu du poing fermé, dans bones[BONE.HR] (main gauche : x opposé) : c'est là que passe l'axe d'une poignée. */
export const HOLD = [-0.036, -0.062, 0];
/** Durée (s) de la pose 'roll' : une rotation complète. */
export const ROLL_SEC = 0.55;

let material = null;
const SOLID = { value: 1 };
function getMaterial() { return material || (material = buildMaterial(SOLID)); }
/** fade = { value } : 1 opaque, moins = trame à claire-voie. Même programme GPU pour tous les personnages. */
function buildMaterial(fade) {
  const a = getAtlas();
  const material = new THREE.MeshStandardMaterial({
    map: a.map, normalMap: a.normalMap, roughnessMap: a.roughnessMap, normalScale: new THREE.Vector2(0.9, 0.9),
    vertexColors: true, roughness: 1, metalness: 0, side: THREE.DoubleSide, shadowSide: THREE.BackSide, alphaTest: 0.5,
  });
  material.name = 'personnages';
  // peau : teinte chaude ajoutée à la lumière diffuse reçue (diffusion sous-cutanée très simplifiée) ; masque = canal bleu de la rugosité
  material.onBeforeCompile = (sh) => {
    sh.uniforms.mzFade = fade;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float mzFade;')
      .replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\n\tif ( mzFade < 0.995 && fract( 52.9829189 * fract( dot( floor( gl_FragCoord.xy ), vec2( 0.06711056, 0.00583715 ) ) ) ) > mzFade ) discard;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\tfloat mzSkin = 0.0;\n\t#ifdef USE_ROUGHNESSMAP\n\t\tmzSkin = texture2D( roughnessMap, vRoughnessMapUv ).b;\n\t#endif')
      .replace('#include <opaque_fragment>', 'outgoingLight += mzSkin * vec3( 0.2, 0.05, 0.025 ) * ( reflectedLight.indirectDiffuse + reflectedLight.directDiffuse );\n\t#include <opaque_fragment>');
    // l'anticrénelage extrapole les couleurs au bord des triangles : sans borne, des valeurs négatives ou démesurées passent dans le halo lumineux
    sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', 'diffuseColor.rgb *= clamp( vColor, 0.0, 1.5 );');
  };
  return material;
}

/** Attributs GPU partagés entre tous les personnages de même forme. */
function sharedAttrs(base) {
  if (!base.attrs) base.attrs = {
    position: new THREE.BufferAttribute(base.position, 3), normal: new THREE.BufferAttribute(base.normal, 3), uv: new THREE.BufferAttribute(base.uv, 2),
    skinIndex: new THREE.BufferAttribute(base.skinIndex, 4), skinWeight: new THREE.BufferAttribute(base.skinWeight, 4), index: new THREE.BufferAttribute(base.index, 1),
  };
  return base.attrs;
}
const _c = new THREE.Color();
const BS = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.4), BB = new THREE.Box3(new THREE.Vector3(-1, -0.3, -1), new THREE.Vector3(1, 2.1, 1));
function makeGeometry(base, palette) {
  const n = base.count, color = new Float32Array(n * 3), part = base.part, tone = base.tone;
  for (let i = 0; i < n; i++) { const p = part[i] * 3, k = tone ? tone[i] : 1; color[i * 3] = palette[p] * k; color[i * 3 + 1] = palette[p + 1] * k; color[i * 3 + 2] = palette[p + 2] * k; }
  const g = new THREE.BufferGeometry(), a = sharedAttrs(base);
  g.setAttribute('position', a.position); g.setAttribute('normal', a.normal); g.setAttribute('uv', a.uv);
  g.setAttribute('skinIndex', a.skinIndex); g.setAttribute('skinWeight', a.skinWeight);
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setIndex(a.index);
  g.boundingSphere = BS; g.boundingBox = BB;
  return g;
}
function disposeGeometry(g) {
  // on détache les attributs partagés avant dispose() pour ne libérer que la couleur propre au personnage
  for (const k of ['position', 'normal', 'uv', 'skinIndex', 'skinWeight']) g.deleteAttribute(k);
  g.setIndex(null);
  g.dispose();
}
function makePalette(look) {
  const pal = new Float32Array(NCOL * 3), c = look.colors;
  const put = (i, hex, k = 1) => { _c.set(hex); pal[i * 3] = _c.r * k; pal[i * 3 + 1] = _c.g * k; pal[i * 3 + 2] = _c.b * k; };
  PAL.forEach((name, i) => { if (name) put(i, c[name]); });
  put(7, '#131316'); put(9, '#ffffff'); put(14, c.skin, 0.72); put(15, '#b9bbc0'); put(16, '#e4dcd3'); put(17, c.hair, 0.62);
  extendPalette(look, put);
  return pal;
}

// temporaires (aucune allocation par frame)
const _tmp = new Float32Array(PN);
const _S = new THREE.Vector3(), _T = new THREE.Vector3(), _d = new THREE.Vector3(), _pole = new THREE.Vector3(), _E = new THREE.Vector3(), _u1 = new THREE.Vector3(), _u2 = new THREE.Vector3();
const _qU = new THREE.Quaternion(), _qF = new THREE.Quaternion(), _qi = new THREE.Quaternion(), DOWN = new THREE.Vector3(0, -1, 0), XAXIS = new THREE.Vector3(1, 0, 0);
const L_UP = SHOULDER_Y - ELBOW_Y, L_WRIST = ELBOW_Y - WRIST_Y, L_FORE = L_WRIST + 0.075;
const { H, SP, CH, NK, HD, AL, FL, HL, AR, FR, HR, TL, TR, LID, GL, GR } = BONE;
// roulade : hauteur (m) à ajouter tout au long du tour pour que le corps reste posé au sol (mesurée sur le maillage déformé,
// 23 instants) : dos nu, puis avec un sac à dos
const LIFT_FWD = [0.01, 0.135, 0.112, 0.126, 0.104, 0.111, 0.093, 0.062, 0.02, -0.033, -0.071, -0.103, -0.136, -0.16, -0.184, -0.195, -0.19, -0.18, -0.171, -0.007, 0.054, 0.051, 0.012];
const LIFT_BACK = [0.01, 0.121, 0.061, -0.169, -0.169, -0.171, -0.186, -0.193, -0.184, -0.159, -0.136, -0.103, -0.071, -0.033, 0.02, 0.057, 0.109, 0.163, 0.125, 0.116, 0.096, 0.066, 0.012];
const LIFT_FWD_BAG = [0.01, 0.136, 0.105, 0.126, 0.104, 0.111, 0.093, 0.071, 0.037, 0.027, 0.008, 0.003, 0.002, -0.017, -0.043, -0.048, -0.077, -0.133, -0.171, -0.007, 0.056, 0.054, 0.012];
const LIFT_BACK_BAG = [0.01, 0.122, 0.062, -0.168, -0.17, -0.127, -0.073, -0.046, -0.043, -0.017, 0.002, 0.003, 0.008, 0.027, 0.037, 0.066, 0.109, 0.163, 0.125, 0.116, 0.096, 0.068, 0.012];
const YAXIS = new THREE.Vector3(0, 1, 0);
const _qH = new THREE.Quaternion(), _qC = new THREE.Quaternion(), _qA = new THREE.Quaternion(), _pC = new THREE.Vector3(), _nb = new THREE.Vector3(), _tg = new THREE.Vector3();
// tenue d'outil : repère de l'outil et des deux mains, dans le repère du squelette
const _qT = new THREE.Quaternion(), _qR = new THREE.Quaternion(), _qD = new THREE.Quaternion(), _qL = new THREE.Quaternion(), _o = new THREE.Vector3(), _w1 = new THREE.Vector3(), _w2 = new THREE.Vector3(), ZAXIS = new THREE.Vector3(0, 0, 1);
const GRIP_TILT = 0.15; // rad : la poignée penche en arrière, le poing suit
const Q_GRIP = new THREE.Quaternion().setFromAxisAngle(XAXIS, Math.PI / 2 - GRIP_TILT); // main -> outil : doigts vers l'avant, pouce en haut
const Q_HELP = new THREE.Quaternion().setFromAxisAngle(XAXIS, Math.PI / 2 - 0.1); // main gauche en soutien
const PINCH = [0.028, -0.08, -0.05]; // entre le pouce et l'index de la main gauche
const Q_PINCH = new THREE.Quaternion(); // main gauche devant la clé : doigts vers la droite, pouce en haut, paume vers soi
{ const f = new THREE.Vector3(0.78, 0.12, -0.6).normalize(), th = new THREE.Vector3(0, 1, 0).addScaledVector(f, -f.y).normalize(), n = new THREE.Vector3().crossVectors(f, th); Q_PINCH.setFromRotationMatrix(new THREE.Matrix4().makeBasis(n, f.clone().negate(), th.clone().negate())); }
const smooth01 = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
const wrapPi = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const NO_GRIP = new Set(['snore', 'wipe', 'cower', 'clap', 'sit', 'lying', 'getup', 'glide', 'stumble']); // mains ouvertes ou prises ailleurs
let counter = 0;
const NECK_IN = 0.016, NKB = BONE.NK; // m

/**
 * Crée un personnage.
 * @param ctx contexte du jeu (ctx.camera sert au niveau de détail automatique ; facultatif)
 * @param opts { color (haut), skin, name (graine des variations), lod (true = toujours simplifié, false = toujours complet,
 *               défaut : automatique), shadow, gender 'm'|'f', age, height (m), build (−1..1), outfit {top, bottom, shoes, hair, hat, bag, ...} }
 */
export function createCharacter(ctx, opts = {}) {
  const look = makeLook(opts.weather === undefined && ctx?.env?.weather ? { ...opts, weather: ctx.env.weather } : opts);
  if (ctx?.quality === 'low') setAtlasScale(0.5);
  const lodMode = opts.lod === true ? 'lod' : opts.lod === false ? 'full' : 'auto';
  const camera = ctx?.camera || null;
  // tête : un peu plus forte que le gabarit de base, et relativement plus grosse chez les petits et les enfants
  const headK = HEAD_SCALE * (1 + 0.33 * (look.kid || 0)) * Math.pow(look.height / REF_HEIGHT, -0.55);
  const scale = look.height / (1.565 - NECK_IN + 0.215 * headK * look.shape[1]);
  look.gait.att = look.attitude;
  tuneGait(look, scale);
  const palette = makePalette(look);
  const id = counter++;

  const group = new THREE.Group();
  group.name = 'personnage:' + (opts.name ?? '');
  const rig = new THREE.Group();
  rig.scale.setScalar(scale);
  group.add(rig);

  // --- squelette (positions de repos propres à la morphologie)
  const full0 = lodMode === 'lod' ? null : buildBody(look, false);
  const lod0 = lodMode === 'lod' ? buildBody(look, true) : null;
  const bonePos = (full0 || lod0).bonePos;
  const bones = [], rest = [];
  for (let i = 0; i < NB; i++) {
    const b = new THREE.Bone(), p = BONE_PARENT[i], bp = bonePos[i];
    rest.push(p < 0 ? bp : [bp[0] - bonePos[p][0], bp[1] - bonePos[p][1], bp[2] - bonePos[p][2]]);
    b.position.set(rest[i][0], rest[i][1], rest[i][2]);
    if (p >= 0) bones[p].add(b);
    bones.push(b);
  }
  rig.add(bones[0]);
  const skeleton = new THREE.Skeleton(bones);
  rig.updateMatrixWorld(true);
  const shx = bonePos[AR][0], armOff = SHOULDER_Y - bonePos[CH][1];

  let castShadow = opts.shadow ?? true, seenAt = -1e9, bindMatrix = null;
  const meshes = { full: null, lod: null };
  function makeMesh(kind, base) {
    const m = new THREE.SkinnedMesh(makeGeometry(base || buildBody(look, kind === 'lod'), palette), getMaterial());
    m.frustumCulled = true; m.receiveShadow = false;
    m.castShadow = castShadow && (kind === 'full' || lodMode === 'lod' && opts.shadow === true);
    m.boundingSphere = BS; m.boundingBox = BB;
    m.onBeforeRender = () => { seenAt = performance.now(); };
    rig.add(m);
    if (bindMatrix) m.bind(skeleton, bindMatrix); else { m.bind(skeleton); bindMatrix = m.bindMatrix; }
    meshes[kind] = m;
    return m;
  }
  let current = lodMode === 'lod' ? makeMesh('lod', lod0) : makeMesh('full', full0);
  // (après la liaison au squelette) les petites tailles gardent une tête proportionnellement un peu plus grande
  bones[HD].scale.set(headK * look.shape[0], headK * look.shape[1], headK * look.shape[2]); // visages ronds, carrés, fins (look-head.js)
  bones[LID].scale.y = 0.2;
  bones[NKB].position.y -= NECK_IN * 0.4; bones[HD].position.y -= NECK_IN * 0.6; // cou un peu plus court que le gabarit
  function show(kind) {
    const m = meshes[kind] || makeMesh(kind);
    if (m === current) return;
    current.visible = false; m.visible = true; current = m;
  }

  const weights = {}; for (const a of ANIMS) weights[a] = a === 'idle' ? 1 : 0;
  const P = new Float32Array(PN);
  // état partagé avec les poses : assis (recline, steer), déséquilibre (stS, stX, stZ), au sol (lie, lieT, face), relevé (gu)
  const g = look.gait, st = { recline: 0.3, steer: 0, stS: 0, stX: 0, stZ: -1, lie: null, lieT: 0, face: 'back', gu: 0, grT: 0, rise: 0, rl: 1 };
  let anim = 'idle', after = null, speed = 0, vSmooth = 0, phi = g.phase, t = g.phase * 3, acc = 0, frame = id, first = true;
  let wheel = null, steer = 0;
  // plané (contrat v7) : voile créée à la demande (premier 'glide'), inclinaison latérale st.bank lissée
  let sail = null, bank = 0, bankS = 0;
  function ensureSail() {
    if (sail) return;
    const low = ctx?.quality === 'low';
    sail = createSail(THREE, { color: look.colors.top, lines: !low, shadow: !low && castShadow });
    sail.mesh.visible = false;
    group.add(sail.mesh);
  }
  // couche de visée (missions d'agent) : consignes, puis valeurs lissées
  const aim = { w: 0, hold: 0, pitch: 0, twist: 0, two: true, long: 0, reload: -1, tool: null, grip: false, moving: false, fwd: 1, side: 0 };
  const toolTurn = new THREE.Quaternion(); let gr = 0;
  let aw = 0, hw = 0, aPitch = 0, aTwist = 0, aLong = 0, aTwo = 1, rel = 0, relK = 0, hipYaw = 0, back = false, dirS = 1, kick = 0, kickV = 0;
  const fl = { t: 1, x: 0, z: 0, k: 0 };
  let rise = 0, rollBack = false, fadeMat = null, fadeK = 1;
  const fadeU = { value: 1 };
  let lastYaw = null, yawRate = 0, lean = 0, pitchLean = 0, lastV = 0;
  const gaze = createGaze();
  let blinkT = 1 + (g.phase % 3), blink = 0, lodT = (id % 10) * 0.03;
  // chute / position au sol : down = 0 debout .. 1 couché (orientation qDown autour du bassin)
  let rd = null, down = 0, knocks = 0;
  const qDown = new THREE.Quaternion().setFromAxisAngle(XAXIS, Math.PI / 2);
  const ragdoll = { active: false, settled: false, air: false, face: null };
  const falling = () => ragdoll.active && !ragdoll.settled;
  function ensureLie() { if (!st.lie) { st.lie = new Float32Array(PN); liePose(st.lie, 'back', (g.phase * 0.37) % 1, (g.phase * 0.61) % 1, 0.118); st.face = 'back'; } }

  /** Bras tendu vers le volant (cinématique inverse à deux segments, dans le repère du squelette). */
  function armIK(side, w, a3, rootY) {
    const A = side < 0 ? AL : AR, F = side < 0 ? FL : FR;
    const a1 = P[H * 3], a2 = a1 + P[SP * 3];
    // épaule : cinématique directe (le buste ne tourne qu'autour de X en pose assise)
    _S.set(side * shx, rootY + 0.12 * Math.cos(a1) + 0.16 * Math.cos(a2) + armOff * Math.cos(a3), 0.12 * Math.sin(a1) + 0.16 * Math.sin(a2) + armOff * Math.sin(a3));
    const al = (side * 78 + steer * 75) * Math.PI / 180, r = wheel.r;
    _T.set(wheel.x + Math.sin(al) * (r + 0.02), wheel.y + Math.cos(al) * r * 0.913, wheel.z - Math.cos(al) * r * 0.408 - 0.035); // paume contre l'extérieur du cercle
    _d.subVectors(_T, _S);
    const D = Math.min(L_UP + L_FORE - 0.004, Math.max(0.12, _d.length()));
    _d.normalize();
    const a = (L_UP * L_UP - L_FORE * L_FORE + D * D) / (2 * D), h = Math.sqrt(Math.max(0, L_UP * L_UP - a * a));
    _pole.set(side * 0.35, -1, 0.25); _pole.addScaledVector(_d, -_pole.dot(_d)).normalize();
    _E.copy(_S).addScaledVector(_d, a).addScaledVector(_pole, h);
    _u1.subVectors(_E, _S).normalize();
    _u2.copy(_S).addScaledVector(_d, D).sub(_E).normalize();
    _qi.setFromAxisAngle(XAXIS, -a3); // vers le repère de la poitrine
    _u1.applyQuaternion(_qi); _u2.applyQuaternion(_qi);
    _qU.setFromUnitVectors(DOWN, _u1);
    _qi.copy(_qU).invert(); _u2.applyQuaternion(_qi);
    _qF.setFromUnitVectors(DOWN, _u2);
    bones[A].quaternion.slerp(_qU, w); bones[F].quaternion.slerp(_qF, w); bones[side < 0 ? BONE.HL : BONE.HR].rotation.z = -side * 0.42 * w; bones[side < 0 ? BONE.GL : BONE.GR].rotation.z = -side * 1.25 * w; // doigts refermés sur le cercle
  }

  /** Couche de visée, avant l'écriture des os : buste, tête, sursaut. */
  function aimTorso() {
    if (aw > 0.003) {
      // tangage réparti du bassin à la tête ; l'épaule droite recule, la tête reste dans l'axe
      const tp = aPitch * aw, bl = aw * (1 - 0.35 * aLong);
      P[SP * 3] += tp * 0.16; P[CH * 3] += tp * 0.26; P[NK * 3] += tp * 0.22; P[HD * 3] += tp * 0.28;
      P[CH * 3 + 1] += -0.2 * bl; P[NK * 3 + 1] = P[NK * 3 + 1] * (1 - aw) + 0.1 * bl; P[HD * 3 + 1] = P[HD * 3 + 1] * (1 - aw) + 0.12 * bl;
      P[HD * 3 + 2] = P[HD * 3 + 2] * (1 - aw) + 0.05 * aw;
    }
    if (hw > 0.003) { // outil à la taille : on regarde devant soi, pas son téléphone
      const k = hw * (1 - aw) * Math.min(1, weights.idle + weights.walk);
      P[NK * 3] += (0.05 - P[NK * 3]) * k; P[HD * 3] += (0.02 - P[HD * 3]) * k; P[HD * 3 + 1] *= 1 - 0.7 * k;
    }
    if (aTwist) { P[SP * 3 + 1] += aTwist * 0.4; P[CH * 3 + 1] += aTwist * 0.6; }
    if (hipYaw) { P[H * 3 + 1] += hipYaw * 0.5; P[SP * 3 + 1] -= hipYaw * 0.24; P[CH * 3 + 1] -= hipYaw * 0.26; }
    if (kick) { P[SP * 3] += 0.05 * kick; P[CH * 3] += 0.07 * kick; P[HD * 3] -= 0.05 * kick; }
    if (fl.t < 0.25) {
      const u = fl.t / 0.25, a = fl.k * (u < 0.16 ? u / 0.16 : (1 - (u - 0.16) / 0.84) ** 2);
      P[H * 3] += a * 0.14 * fl.z; P[SP * 3] += a * 0.3 * fl.z; P[CH * 3] += a * 0.24 * fl.z; P[NK * 3] -= a * 0.3 * fl.z;
      P[SP * 3 + 2] -= a * 0.26 * fl.x; P[CH * 3 + 2] -= a * 0.2 * fl.x; P[HD * 3 + 2] += a * 0.2 * fl.x; P[DY] -= a * 0.035;
    }
  }
  /**
   * Bras `side` vers le point _tg (repère du squelette) : deux segments, coude vers le bas et l'extérieur ; w = poids.
   * hand : orientation voulue de la main (_tg est alors le POIGNET) ; sinon main dans l'axe et _tg au creux de la paume.
   */
  function reach(side, w, out, hand) {
    const A = side < 0 ? AL : AR, F = side < 0 ? FL : FR, W = side < 0 ? HL : HR, L2 = hand ? L_WRIST : L_FORE;
    _S.set(rest[A][0], rest[A][1], rest[A][2]).applyQuaternion(_qC).add(_pC);
    _d.subVectors(_tg, _S);
    const D = Math.min(L_UP + L2 - 0.004, Math.max(0.14, _d.length()));
    _d.normalize();
    const a = (L_UP * L_UP - L2 * L2 + D * D) / (2 * D), h = Math.sqrt(Math.max(0, L_UP * L_UP - a * a));
    _pole.set(side * out, -1, 0.2); _pole.addScaledVector(_d, -_pole.dot(_d)).normalize();
    _E.copy(_S).addScaledVector(_d, a).addScaledVector(_pole, h);
    _u1.subVectors(_E, _S).normalize();
    _u2.copy(_S).addScaledVector(_d, D).sub(_E).normalize();
    _qi.copy(_qC).invert();
    _u1.applyQuaternion(_qi); _u2.applyQuaternion(_qi);
    _qU.setFromUnitVectors(DOWN, _u1);
    _qi.copy(_qU).invert(); _u2.applyQuaternion(_qi);
    _qF.setFromUnitVectors(DOWN, _u2);
    if (hand) { // poignet : l'écart de torsion est partagé avec l'avant-bras, comme un vrai bras
      _qi.copy(_qC).multiply(_qU).multiply(_qF).invert().multiply(hand);
      const tw = wrapPi(2 * Math.atan2(_qi.y, _qi.w)) * 0.55;
      _qA.setFromAxisAngle(YAXIS, tw); _qF.multiply(_qA);
      _qA.invert(); _qi.premultiply(_qA);
    } else _qi.identity();
    bones[A].quaternion.slerp(_qU, w); bones[F].quaternion.slerp(_qF, w);
    bones[W].quaternion.slerp(_qi, w);
  }
  /** Doigts de la main `side` repliés de a rad autour de ce qu'elle tient. */
  const close = (side, a, w) => { const r = bones[side < 0 ? GL : GR].rotation; r.x *= 1 - w; r.y *= 1 - w; r.z += (-side * a - r.z) * w; };
  /** Couche de visée, après l'écriture des os : jambes orientées dans le sens de la marche, puis mains sur l'outil. */
  function aimLimbs() {
    if (hipYaw) { _qi.setFromAxisAngle(YAXIS, hipYaw * 0.5); bones[TL].quaternion.premultiply(_qi); bones[TR].quaternion.premultiply(_qi); }
    if (gr > 0.004) close(1, 1.15, gr); // il tient quelque chose, même au repos
    const lax = GRIPS[aim.tool] ? 0 : gr * (1 - hw) * (1 - (weights.surrender || 0)); // accessoire de voleur pendu au bras : le bras s'écarte de la jambe
    if (lax > 0.004) { _qi.setFromAxisAngle(ZAXIS, 0.2 * lax); bones[AR].quaternion.premultiply(_qi); }
    if (hw < 0.004) return;
    // poitrine dans le repère du squelette, base du cou
    _qH.copy(bones[H].quaternion); _pC.copy(bones[H].position);
    _nb.set(rest[SP][0], rest[SP][1], rest[SP][2]).applyQuaternion(_qH); _pC.add(_nb);
    _qH.multiply(bones[SP].quaternion);
    _nb.set(rest[CH][0], rest[CH][1], rest[CH][2]).applyQuaternion(_qH); _pC.add(_nb);
    _qC.copy(_qH).multiply(bones[CH].quaternion);
    _nb.set(0, armOff, 0).applyQuaternion(_qC).add(_pC);
    _qL.setFromAxisAngle(XAXIS, aPitch);
    const run = weights.run + weights.flee, walk = weights.walk + weights.aimwalk + weights.crouchwalk;
    const bobY = (0.022 * run + 0.007 * walk) * Math.cos(2 * phi) * (1 - 0.7 * aw), bobX = (0.035 * run + 0.01 * walk) * Math.sin(phi) * (1 - 0.8 * aw);
    const G3 = GRIPS[aim.tool], L = aLong, br = Math.sin(t * 1.6 + g.phase) * 0.004;
    if (G3) return holdTool(G3, bobX, bobY + br);
    for (let side = 1; side >= -1; side -= 2) {
      if (side < 0 && aTwo < 0.01) break;
      const R = side > 0;
      // visée : outil court à bout de bras sous les yeux, outil long crosse à l'épaule
      if (R) _tg.set(0.075 + 0.05 * L, -0.015 - 0.085 * L, -0.5 + 0.24 * L); else _tg.set(0.045 + 0.065 * L, -0.055 - 0.055 * L, -0.485 + 0.105 * L);
      _tg.x += bobX; _tg.y += bobY + br + 0.02 * kick; _tg.z += 0.075 * kick;
      _tg.applyQuaternion(_qL);
      // repos : outil à la taille, pointé devant soi
      if (R) _d.set(0.13 + 0.03 * L, -0.375 + 0.03 * L, -0.27 + 0.1 * L); else _d.set(0.05 + 0.09 * L, -0.385 + 0.025 * L, -0.3 + 0.01 * L);
      _d.x += bobX; _d.y += bobY + br; _d.z += 0.05 * kick;
      _d.lerp(_tg, aw);
      _tg.copy(_nb).add(_d);
      reach(side, R ? hw : hw * aTwo, R ? 0.55 : 0.75);
      close(side, 1.1, R ? hw : hw * aTwo);
    }
  }
  /** Les deux mains sur un outil : son repère (_o, _qT) d'abord, puis chaque poing refermé sur sa poignée. _qL = tangage de visée. */
  function holdTool(G3, bx, by) {
    const L = aLong, r = rel, e = aw * aw * (3 - 2 * aw), ts = G3.size / scale, crank = G3.wind;
    _qT.setFromAxisAngle(YAXIS, 0.12).multiply(_qi.setFromAxisAngle(XAXIS, L > 0.5 ? -0.14 : -0.28)).slerp(_qL, e).multiply(toolTurn);
    // milieu de la poignée : visée (outil court à bout de bras sous les yeux, outil long crosse à l'épaule), ou à la taille
    _tg.set(0.07 + 0.055 * L + bx, -0.015 - 0.085 * L + by + 0.02 * kick, -0.5 + 0.24 * L + 0.075 * kick).applyQuaternion(_qL);
    _o.set(0.13 + 0.03 * L + bx, -0.375 + 0.03 * L + by, -0.27 + 0.1 * L + 0.05 * kick).lerp(_tg, aw);
    if (r > 0) { // recharge, à hauteur d'épaule et à droite du corps : visible depuis la caméra d'épaule
      if (crank) _tg.set(0.255 - 0.04 * L, -0.05 + 0.012 * Math.sin(relK * 40), -0.33);
      else _tg.set(0.2, -0.12 + 0.055 * Math.sin(relK * 38), -0.3 - 0.02 * Math.sin(relK * 38)); // le Barbouilleur se secoue comme un pot de peinture
      _o.lerp(_tg, r);
    }
    _o.add(_nb);
    _qD.copy(_qT).multiply(Q_GRIP);
    _tg.fromArray(G3.main).multiplyScalar(ts).applyQuaternion(_qT).add(_o).sub(_w1.fromArray(HOLD).applyQuaternion(_qD));
    reach(1, hw, 0.55, _qD); close(1, 1.25, hw);
    const w = hw * aTwo; if (w < 0.004) return;
    _qD.copy(_qT).multiply(Q_HELP);
    _w1.fromArray(HOLD); _w1.x = -_w1.x; if (!L) _w1.x += 0.022; // (outil court : par-dessus les doigts de la main droite)
    _tg.fromArray(G3.two).multiplyScalar(ts).applyQuaternion(_qT).add(_o).sub(_w1.applyQuaternion(_qD));
    let c = 1.25;
    if (r > 0 && crank) { // elle lâche la poignée, pince la clé (ou le bouton de la manivelle) et tourne
      const q = wristOf(relK, G3.turns), an = -windOf(relK, G3.turns) * Math.PI * 2;
      _qR.copy(_qT).multiply(_qi.setFromAxisAngle(XAXIS, crank[3] ? 0 : 0.75 - 1.5 * q)).multiply(Q_PINCH);
      _w2.set(crank[0], crank[1] + crank[3] * Math.cos(an), crank[2] + crank[3] * Math.sin(an)).multiplyScalar(ts).applyQuaternion(_qT).add(_o).sub(_w1.fromArray(PINCH).applyQuaternion(_qR));
      _tg.lerp(_w2, r); _qD.slerp(_qR, r); c += (1.15 + 0.25 * q - c) * r;
    }
    reach(-1, w, 0.75 + 0.5 * r, _qD); close(-1, c, w);
  }

  /** Oriente le corps entier autour du bassin (chute, position couchée, relevé). */
  function poseRig(q, px, py, pz) {
    rig.quaternion.copy(q);
    _S.set(px, py, pz); _T.copy(_S).applyQuaternion(q);
    rig.position.set((_S.x - _T.x) * scale, (_S.y - _T.y) * scale, (_S.z - _T.z) * scale);
  }

  function apply() {
    if (falling()) { // chute physique : la pose vient entièrement du ragdoll
      const a = rd.a;
      for (let i = 0; i < NB; i++) bones[i].rotation.set(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]);
      bones[0].position.set(rest[0][0] + rd.dx, rd.h, rest[0][2] + rd.dz);
      poseRig(rd.q, rest[0][0] + rd.dx, rd.h, rest[0][2] + rd.dz);
      bones[LID].scale.y = 0.75; // yeux fermés sous le choc
      return;
    }
    P.fill(0);
    let total = 0;
    const v = vSmooth / scale;
    st.steer = steer;
    for (const a of ANIMS) {
      const w = weights[a];
      if (w < 0.004) continue;
      _tmp.fill(0); POSES[a](_tmp, t, g, phi, v, st);
      for (let i = 0; i < PN; i++) P[i] += _tmp[i] * w;
      total += w;
    }
    const k = total > 0 ? 1 / total : 0;
    for (let i = 0; i < PN; i++) P[i] *= k;
    const layer = hw > 0.003 || gr > 0.003 || aw > 0.003 || hipYaw !== 0 || aTwist !== 0 || fl.t < 0.25;
    if (layer) aimTorso();
    for (let i = 0; i < NB; i++) bones[i].rotation.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
    bones[0].position.set(rest[0][0] + P[DX], rest[0][1] + P[DY], rest[0][2] + P[DZ]);
    gazeApply(gaze, bones, P);
    // regard vers l'intérieur du virage
    if (yawRate) { bones[HD].rotation.y += Math.max(-0.35, Math.min(0.35, yawRate * 0.12)) * (1 - weights.sit) * (1 - aw); }
    if (layer) aimLimbs();
    const ws = Math.min(1, weights.sit + weights.sit_chair);
    if (weights.sit > 0.02 && wheel) { const a3 = P[H * 3] + P[SP * 3] + P[CH * 3], ry = rest[0][1] + P[DY]; armIK(-1, weights.sit, a3, ry); armIK(1, weights.sit, a3, ry); }
    if (down > 0.001) {
      const e = down * down * (3 - 2 * down);
      _qU.identity().slerp(qDown, e);
      poseRig(_qU, rest[0][0] + P[DX], rest[0][1] + P[DY], rest[0][2] + P[DZ]);
    } else if (st.rl < 1) {
      // roulade : un tour complet autour du centre du corps en boule, qui redescend au ras du sol puis se relève
      const u = st.rl, e = u + 0.06 * Math.sin(Math.PI * 2 * u), py = 0.5 - 0.08 * Math.sin(Math.PI * u);
      _qU.setFromAxisAngle(XAXIS, (rollBack ? 2 : -2) * Math.PI * e);
      _S.set(0, py, -0.1); _T.copy(_S).applyQuaternion(_qU);
      rig.quaternion.copy(_qU);
      const T = look.bag === 'dos' ? (rollBack ? LIFT_BACK_BAG : LIFT_FWD_BAG) : rollBack ? LIFT_BACK : LIFT_FWD, x = u * (T.length - 1), i = Math.min(T.length - 2, x | 0);
      rig.position.set(0, (_S.y - _T.y + T[i] + (T[i + 1] - T[i]) * (x - i)) * scale, (_S.z - _T.z) * scale);
    } else {
      rig.position.set(0, 0, 0);
      rig.rotation.set(pitchLean * (1 - ws) * (1 - 0.8 * aw), 0, lean * (1 - ws) * (1 - 0.8 * aw) + bankS * weights.glide);
    }
    bones[LID].scale.y = 0.2 + 0.8 * Math.max(blink, weights.lying * 0.45, weights.snore, weights.wipe * 0.8);
  }

  /** Lissages de la couche de visée. */
  function aimUpdate(dt) {
    if (fl.t < 0.25) fl.t += dt;
    if (kick !== 0 || kickV !== 0) { // ressort amorti : recul franc, retour en 0,15 s
      kickV += (-520 * kick - 34 * kickV) * dt; kick += kickV * dt;
      if (kick > 1.4) kick = 1.4;
      if (Math.abs(kick) < 0.004 && Math.abs(kickV) < 0.1) kick = kickV = 0;
    }
    const busy = aim.hold > 0 || aim.grip || gr > 0 || aim.moving || hw > 0 || hipYaw !== 0 || aTwist !== 0 || aim.twist !== 0;
    if (!busy) { dirS = 1; back = false; return; }
    const lie = anim === 'lying' || anim === 'getup' || anim === 'sit' || anim === 'glide' || anim === 'roll', W = lie ? 0 : aim.w, Hd = lie ? 0 : aim.hold;
    const e = (r) => (first ? 1 : 1 - Math.exp(-r * dt));
    aw += (W - aw) * e(W > aw ? 18 : 10); if (W === 0 && aw < 0.003) aw = 0;
    const g1 = aim.grip && !NO_GRIP.has(anim) ? 1 : 0; gr += (g1 - gr) * e(12); if (!g1 && gr < 0.003) gr = 0;
    hw += (Hd - hw) * e(anim === 'roll' ? 30 : 12); if (Hd === 0 && hw < 0.003) hw = 0;
    aPitch += (aim.pitch - aPitch) * e(26); aLong += (aim.long - aLong) * e(10); aTwo += ((aim.two ? 1 : 0) - aTwo) * e(10);
    aTwist += (aim.twist - aTwist) * e(12); if (aim.twist === 0 && Math.abs(aTwist) < 0.003) aTwist = 0;
    // recharge : les mains montent sous les yeux, l'une remonte la clé (ou secoue l'outil long), puis tout revient en joue
    if (aim.reload >= 0) relK = aim.reload;
    const r = aim.reload >= 0 && aim.reload < 1 ? smooth01(aim.reload / 0.16) * (1 - smooth01((aim.reload - 0.88) / 0.12)) : 0;
    rel += (r - rel) * e(24); if (r === 0 && rel < 0.003) rel = 0;
    if (rel > 0) { // l'outil se dresse et roule un peu : la clé, puis le geste, se voient de dos
      const crank = GRIPS[aim.tool]?.wind; toolTurn.setFromAxisAngle(XAXIS, rel * (crank ? 0.32 : 0.75 + 0.12 * Math.sin(relK * 38))).multiply(_qi.setFromAxisAngle(ZAXIS, rel * (crank ? -0.45 : 0.1)));
    } else if (toolTurn.w !== 1) toolTurn.identity();
    // jambes : au-delà d'environ 100° on marche à reculons (phase inversée), avec une marge pour ne pas hésiter de côté
    let want = 0;
    if (aim.moving && vSmooth > 0.2 && !lie) {
      const th = Math.atan2(-aim.side, aim.fwd), m = Math.abs(th);
      if (back ? m < 1.45 : m > 1.85) back = !back;
      want = back ? wrapPi(th + Math.PI) : th;
      want = Math.max(-1.5, Math.min(1.5, want));
    } else if (vSmooth < 0.2) back = false;
    hipYaw += (want - hipYaw) * e(11); if (want === 0 && Math.abs(hipYaw) < 0.004) hipYaw = 0;
    dirS += ((back ? -1 : 1) - dirS) * e(14); if (Math.abs(dirS) > 0.98) dirS = Math.sign(dirS);
  }

  const api = {
    group, bones, look, lodMode,
    get mesh() { return current; },
    /** hauteur du sommet de la tête (m) — pratique pour placer une étiquette de nom */
    height: look.height + 0.02,
    /** échelle du squelette (taille / 1,78) */
    scale,
    /** état de la chute : active (du choc jusqu'à la fin du relevé), settled (corps au repos au sol), air (pas encore touché le sol), face */
    ragdoll,
    /** voile du plané ({ mesh, tris }) une fois créée, null avant le premier 'glide' */
    get sail() { return sail; },
    /** 0 = debout .. 1 = allongé */
    get down() { return falling() ? 1 : down; },
    get anim() { return anim; },
    /**
     * Choc (voiture) : dirX/dirZ = direction du choc dans le monde, speed = vitesse de fermeture en m/s.
     * < ~2,2 m/s (8 km/h) : simple déséquilibre ('stumble') ; au-delà : chute physique puis 'lying'.
     * La trajectoire du groupe dans le monde reste pilotée par l'appelant. Retourne 'stumble' | 'knockdown'.
     */
    knock(o = {}) {
      let dx = o.dirX || 0, dz = o.dirZ || 0; const l = Math.hypot(dx, dz);
      if (l < 1e-4) { dx = 0; dz = -1; } else { dx /= l; dz /= l; }
      const yaw = group.rotation.y, c = Math.cos(yaw), s = Math.sin(yaw);
      const lx = dx * c - dz * s, lz = dx * s + dz * c, sp = Math.abs(o.speed || 0);
      if (falling() || down > 0.5) return 'knockdown'; // déjà à terre
      if (sp < KNOCK_SPEED && down < 0.01) {
        st.stS = 0; st.stX = lx; st.stZ = lz; anim = 'stumble'; after = null;
        return 'stumble';
      }
      if (!rd) rd = new Ragdoll();
      rd.start(lx, lz, sp / scale, P, (id * 7919 + (knocks++) * 104729 + Math.round(g.phase * 1000)) | 0);
      ragdoll.active = true; ragdoll.settled = false; ragdoll.air = true; ragdoll.face = rd.face;
      st.rl = 1; hipYaw = 0;
      anim = 'lying'; after = null; st.gu = 0; down = 1; lean = pitchLean = 0; lastYaw = null; wheel = null;
      first = true; // la pose est recalculée même hors champ au prochain update
      return 'knockdown';
    },
    /**
     * @param s { anim: 'idle'|'walk'|'run'|'sit'|'jump'|'fall'|'stumble'|'lying'|'getup'|'limp'|'flee'|'cower'
     *                  |'aim'|'aimwalk'|'crouch'|'crouchwalk'|'roll'|'surrender'|'snore'|'wipe', speed (m/s), rise (0..1, accroupi), back (roulade),
     *            steer (−1..1, assis), recline (rad, assis), wheel: {x, y, z, r} | null (centre du volant, repère du groupe) }
     * Pendant une chute (knock) les changements d'animation sont ignorés ; depuis 'lying', toute autre animation passe
     * d'abord par 'getup'.
     */
    setState(s = {}) {
      if (s.speed != null) speed = Math.abs(s.speed);
      else if (s.anim) speed = s.anim === 'run' || s.anim === 'flee' ? 5.5 : s.anim === 'walk' || s.anim === 'aimwalk' || s.anim === 'crouchwalk' ? 1.4 : s.anim === 'limp' ? 0.8 : 0;
      if (s.steer != null) steer += (Math.max(-1, Math.min(1, s.steer)) - steer) * 0.25;
      if (s.recline != null) st.recline = s.recline;
      if (s.rise != null) rise = Math.max(0, Math.min(1, +s.rise || 0));
      if (s.bank != null) bank = Math.max(-0.6, Math.min(0.6, +s.bank || 0));
      if (s.wheel !== undefined) wheel = s.wheel ? { x: s.wheel.x / scale, y: s.wheel.y / scale, z: s.wheel.z / scale, r: (s.wheel.r || 0.175) / scale } : null;
      const a = s.anim;
      if (!a || !POSES[a] || a === anim || falling()) { if (a && anim === 'getup' && a !== 'lying' && a !== 'getup') after = a; return; }
      if (anim === 'getup' && st.gu > 0) { if (a === 'lying') { anim = 'lying'; st.gu = 0; down = 1; } else after = a; return; }
      if (a === 'getup') { if (down < 0.5) return; ensureLie(); st.gu = 0; anim = 'getup'; after = null; return; }
      if (a === 'lying') { ensureLie(); st.lieT = 0; anim = 'lying'; return; }
      if (down > 0.5) { ensureLie(); st.gu = 0; anim = 'getup'; after = a; return; } // on ne se téléporte pas debout
      if (a === 'stumble') { st.stS = 0; st.stX = 0; st.stZ = -1; }
      if (a === 'grab') st.grT = 0;
      if (a === 'roll') { st.rl = 0; rollBack = !!s.back; lean = pitchLean = 0; }
      if (a === 'glide') ensureSail(); else bank = 0;
      anim = a;
    },
    /** (lod: true) Version proche à la demande, même squelette et même pose : clients de terrasse à portée de main. */
    setNear(on) { show(on ? 'full' : 'lod'); },
    setShadow(on) { castShadow = !!on; if (meshes.full) meshes.full.castShadow = castShadow; if (sail) sail.mesh.castShadow = castShadow && ctx?.quality !== 'low'; },
    /** Couche de visée : voir l'en-tête du fichier. Appelée à chaque image, ne garde pas l'objet reçu. */
    setAim(o) {
      if (!o) { aim.w = aim.hold = 0; aim.moving = false; aim.twist = 0; aim.reload = -1; aim.grip = false; return; }
      aim.grip = true;
      if (o.w != null) { aim.w = Math.max(0, Math.min(1, +o.w || 0)); if (o.hold == null) aim.hold = aim.w; }
      if (o.hold != null) aim.hold = Math.max(aim.w, Math.min(1, +o.hold || 0));
      if (Number.isFinite(o.pitch)) aim.pitch = Math.max(-1.2, Math.min(1.2, o.pitch));
      if (Number.isFinite(o.twist)) aim.twist = Math.max(-0.9, Math.min(0.9, o.twist));
      if (o.tool !== undefined) aim.tool = GRIPS[o.tool] ? o.tool : null;
      if (o.two != null) aim.two = !!o.two;
      if (o.long != null) aim.long = Math.max(0, Math.min(1, +o.long || 0));
      if (o.reload !== undefined) aim.reload = o.reload == null ? -1 : +o.reload;
      if (o.move !== undefined) { aim.moving = !!o.move && Math.abs(o.move.fwd) + Math.abs(o.move.side) > 0.08; if (aim.moving) { aim.fwd = o.move.fwd; aim.side = o.move.side; } }
    },
    /** poids lissé de la visée (0 : bras libres ou outil à la taille, 1 : en joue) */
    get aimWeight() { return aw; },
    toolTurn,
    /** Recul des bras (0..1), à chaque tir. */
    recoil(k = 0.6) { kickV += 26 * Math.max(0, Math.min(1.5, k)); },
    /** Sursaut du buste (0,25 s) : lx, lz = sens de la poussée dans le repère du personnage (avant = −z), k 0..1. */
    flinch(lx = 0, lz = 1, k = 0.6) { const l = Math.hypot(lx, lz) || 1; fl.x = lx / l; fl.z = lz / l; fl.k = Math.max(0, Math.min(1, k)); fl.t = 0; },
    /** Debout tout de suite : annule chute, position au sol, relevé et roulade, sans fondu. */
    stand() { anim = 'idle'; after = null; speed = 0; st.gu = 0; st.rl = 1; hipYaw = 0; fl.t = 1; api.snap(); first = true; },
    /** Fondu tramé 0..1 (1 = opaque) quand la caméra touche presque le personnage. */
    setFade(k) {
      k = Math.max(0, Math.min(1, k));
      if (k === fadeK) return;
      fadeK = k; fadeU.value = k;
      const m = k >= 0.995 ? getMaterial() : fadeMat || (fadeMat = buildMaterial(fadeU));
      for (const kind of ['full', 'lod']) if (meshes[kind] && meshes[kind].material !== m) meshes[kind].material = m;
    },
    /** Force la pose immédiatement (sans fondu) ; annule une chute en cours. */
    snap() {
      ragdoll.active = ragdoll.settled = ragdoll.air = false;
      if (anim === 'lying') { ensureLie(); down = 1; } else if (anim !== 'getup') { down = 0; st.gu = 0; }
      for (const a of ANIMS) weights[a] = a === anim ? 1 : 0; vSmooth = speed; lean = pitchLean = 0; lastYaw = null; apply();
    },
    update(dt) {
      // --- voile : visible tant que l'animation est 'glide', inclinée avec le corps
      if (sail) {
        const on = anim === 'glide' && !falling();
        if (sail.mesh.visible !== on) sail.mesh.visible = on;
        if (on || bankS !== 0) { bankS += (bank - bankS) * (1 - Math.exp(-8 * dt)); if (!on && Math.abs(bankS) < 0.002) bankS = 0; sail.mesh.rotation.z = bankS + lean; }
      }
      // --- niveau de détail automatique
      if (lodMode === 'auto' && camera) {
        lodT -= dt;
        if (lodT <= 0) {
          lodT = 0.3;
          const e = group.matrixWorld.elements, c = camera.position;
          const d2 = (e[12] - c.x) ** 2 + (e[13] - c.y) ** 2 + (e[14] - c.z) ** 2;
          if (current === meshes.full ? d2 > LOD_FAR * LOD_FAR : d2 < LOD_NEAR * LOD_NEAR) show(current === meshes.full ? 'lod' : 'full');
        }
      }
      // --- chute physique (ne coûte que pendant la chute)
      if (falling()) {
        t += dt;
        rd.step(dt);
        ragdoll.air = !rd.touched;
        if (rd.settled) {
          ragdoll.settled = true; ragdoll.air = false;
          qDown.copy(rd.q); st.lie = rd.lie; st.face = rd.face; st.lieT = 0; down = 1; anim = 'lying';
          for (const a of ANIMS) weights[a] = a === 'lying' ? 1 : 0;
          speed = vSmooth = 0;
        }
        if (first || performance.now() - seenAt <= 300) { first = false; apply(); }
        return;
      }
      const far = current === meshes.lod;
      if (far) { // au loin : pose recalculée une frame sur deux
        acc += dt; frame++;
        if (frame & 1 && !first) return;
        dt = acc; acc = 0;
      }
      t += dt;
      // --- au sol / relevé / déséquilibre
      const special = anim === 'lying' || anim === 'getup';
      if (anim === 'lying') { down = Math.min(1, down + dt / 0.45); st.lieT += dt; }
      else if (anim === 'getup') {
        st.gu += dt / (g.stoop > 0.06 ? 2.5 : 2.0);
        down = 1 - Math.min(1, Math.max(0, (st.gu - 0.14) / 0.4));
        if (st.gu >= 1) { st.gu = 0; down = 0; anim = after || 'idle'; after = null; ragdoll.active = ragdoll.settled = false; for (const a of ANIMS) weights[a] = a === 'idle' ? 1 : 0; }
      } else if (down > 0) { down = Math.max(0, down - dt / 0.4); if (down === 0) ragdoll.active = ragdoll.settled = false; }
      if (anim === 'grab') st.grT = Math.min(1, st.grT + dt / 0.75);
      if (st.rl < 1) { st.rl += dt / ROLL_SEC; if (st.rl >= 1) { st.rl = 1; if (anim === 'roll') { anim = after || 'crouch'; after = null; } } }
      if (st.rise !== rise) { st.rise += (rise - st.rise) * (1 - Math.exp(-13 * dt)); if (Math.abs(st.rise - rise) < 0.002) st.rise = rise; }
      aimUpdate(dt);
      if (anim === 'stumble') { st.stS += dt / 1.15; if (st.stS >= 1) { st.stS = 1; anim = after || 'idle'; after = null; } }
      const k = first ? 1 : 1 - Math.exp(-(anim === 'roll' ? 30 : special || weights.roll > 0.05 ? 16 : 9) * dt);
      for (const a of ANIMS) weights[a] += ((a === anim ? 1 : 0) - weights[a]) * k;
      // vitesse lissée (démarrages / arrêts progressifs) et cadence calée sur la vitesse réelle
      vSmooth += (speed - vSmooth) * (first ? 1 : 1 - Math.exp(-7 * dt));
      const runW = weights.run + weights.flee, moving = weights.walk + weights.limp + weights.aimwalk + weights.crouchwalk + runW;
      if (moving > 0.01) phi += phaseRate(Math.max(vSmooth / scale, 0.35), runW / moving, g.cadence) * dt * dirS;
      if (phi > 1e4) phi -= Math.PI * 2 * 1000; else if (phi < -1e4) phi += Math.PI * 2 * 1000;
      // inclinaison dans les virages et à l'accélération (déduites du mouvement du groupe)
      const yaw = group.rotation.y;
      if (lastYaw !== null && dt > 0 && down <= 0) {
        let dy = yaw - lastYaw; if (dy > Math.PI) dy -= Math.PI * 2; else if (dy < -Math.PI) dy += Math.PI * 2;
        const kk = 1 - Math.exp(-6 * dt);
        yawRate += (Math.max(-4, Math.min(4, dy / dt)) - yawRate) * kk;
        lean += (Math.max(-0.22, Math.min(0.22, yawRate * vSmooth * 0.022)) - lean) * kk;
        pitchLean += (Math.max(-0.1, Math.min(0.1, -((vSmooth - lastV) / dt) * 0.012)) - pitchLean) * kk;
      }
      lastYaw = yaw; lastV = vSmooth;
      // clignement des yeux
      if (!far) {
        blinkT -= dt; if (blinkT < 0) { blink = lidCurve(-blinkT); if (blinkT < -BLINK_SEC) { blink = 0; blinkT = nextBlink(t, g); } }
        gazeUpdate(gaze, dt, t, g, ctx, api, group, look.height, down > 0 ? 0 : weights.idle + weights.walk * 0.8 + weights.sit_chair);
      } else gaze.w *= 0.8;
      // hors champ depuis un moment : on ne recalcule pas la pose
      if (!first && performance.now() - seenAt > 300) return;
      first = false;
      apply();
    },
    dispose() {
      group.removeFromParent();
      for (const kind of ['full', 'lod']) if (meshes[kind]) disposeGeometry(meshes[kind].geometry);
      if (sail) { sail.dispose(); sail = null; }
      fadeMat?.dispose(); fadeMat = null;
      skeleton.dispose();
    },
  };
  apply();
  seenAt = performance.now();
  return api;
}

/** Précharge l'atlas et le matériau (évite un à-coup à la première apparition). */
export function warmupCharacters() { getMaterial(); }
export { BONE };
