// Matériau « surface » : un seul MeshStandardMaterial (éclairage, ombres et brouillard de la scène)
// dont l'albédo/normales/rugosité viennent d'une texture en couches choisie par sommet (aSurf.x).
// aSurf = (couche, biais de profondeur, mode, -)
//   mode 0 : texture plaquée en coordonnées monde (xz) ; 1 : coordonnées uv (murs, en mètres)
//   mode 2 : pointillés de peinture le long de uv.y (période 1) ; 3 : bandes de passage piéton le long de uv.x
//   mode 4 : peinture pleine ; 5 : peinture pleine émissive (éclairage de tunnel, balisage)
// couche 8 = sol générique : le masque choisit la matière et découpe le sol (fleuve, tranchées). Deux formats de
// masque (voir masks.js) : 'legacy' (poids V/B lissés) et 'classes' (indice de classe par texel, mélange bilinéaire).
import { LAYER_SIZE } from './textures.js';
import { CLASSES, C_BASE, C_GRAVEL, C_OUTSIDE, C_OUTSIDE2, MAX_OUTER, OV_SCALE, OV_ZERO, EDGE_SCALE, LEG_SCALE } from './masks.js';

/**
 * @param mask { texture, rect (Vector4 x0, z0, 1/tailleX, 1/tailleZ), size (texels), inner? (Vector4 minX, minZ, maxX, maxZ :
 *              emprise des données ; au-delà le sol « urbain » passe à un terrain neutre) }
 *   Hors du rectangle du masque (sol lointain, jupe) : classe de base (pas de relecture du texel de bord) ; évidé
 *   seulement dans les chenaux du fleuve prolongés (outer : { vec: Vector4[MAX_OUTER] (côté, a, b), rect }).
 *   bounds : emprise des données (au-delà, variation anti-répétition des textures du sol).
 *   overlay (cartes fines) : B = distance à la surcouche d'allées, A = sa classe ; pathFade (début, fin) : estompage
 *   des allées avec la distance à lodCenter (centre du chargement des tuiles ; la carte grossière ne les porte pas).
 *   edge (cartes fines) : texture R8, distance de chaque texel de bord à l'arête de polygone qui borde sa classe
 *   (masks.edgeStamp) ; le shader en tire des bords de classes droits et lisses (sinon fondu sur le texel + bruit).
 * @param opts { classes: bool } format du masque ; { wetGloss: bool } chaussée mouillée luisante (sinon assombrie seulement)
 */
export function createSurfaceMaterial(THREE, tex, mask, uniforms, opts = {}) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  const inv = LAYER_SIZE.map((s) => (1 / s).toFixed(5)).join(', ');
  const classes = !!opts.classes, wetGloss = !!opts.wetGloss;
  const uWet = uniforms.uWet || { value: 0 };
  const f = (v) => (+v).toFixed(3);
  const clLayer = CLASSES.map((c) => c[0]).join(', '), clTint = CLASSES.map((c) => `vec3(${f(c[1])}, ${f(c[2])}, ${f(c[3])})`).join(', '), clRough = CLASSES.map((c) => f(c[4])).join(', ');
  const uMask = { value: mask.texture }, uMaskRect = { value: mask.rect }, uMaskSize = { value: mask.size || 1 };
  const uDataRect = { value: mask.inner || new THREE.Vector4(-1e9, -1e9, 1e9, 1e9) };
  const none = new THREE.Vector4(-1, 0, 0, 0);
  const uOuterW = { value: Array.from({ length: MAX_OUTER }, (_, i) => mask.outer?.vec?.[i] || none) };
  const uOuterRect = { value: mask.outer?.rect || new THREE.Vector4(-1e9, -1e9, 1e9, 1e9) };
  const uBounds = { value: mask.bounds || uDataRect.value };
  const uEdge = { value: mask.edge || mask.texture }, uEdgeOn = { value: mask.edge ? 1 : 0 };
  const uOverlay = { value: mask.overlay ? 1 : 0 }, uPathFade = { value: mask.pathFade || new THREE.Vector2(1e9, 2e9) }, uLodC = { value: mask.lodCenter || new THREE.Vector2() };
  mat.userData.mask = { uMask, uMaskRect, uMaskSize, uEdge };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSurfAlb = { value: tex.albedo };
    sh.uniforms.uSurfNrm = { value: tex.normal };
    sh.uniforms.uMask = uMask;
    sh.uniforms.uMaskRect = uMaskRect;
    sh.uniforms.uMaskSize = uMaskSize;
    sh.uniforms.uDataRect = uDataRect;
    sh.uniforms.uOuterW = uOuterW;
    sh.uniforms.uOuterRect = uOuterRect;
    sh.uniforms.uBounds = uBounds;
    sh.uniforms.uOverlay = uOverlay;
    sh.uniforms.uEdge = uEdge;
    sh.uniforms.uEdgeOn = uEdgeOn;
    sh.uniforms.uPathFade = uPathFade;
    sh.uniforms.uLodC = uLodC;
    sh.uniforms.uNight = uniforms.uNight;
    sh.uniforms.uWet = uWet;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aSurf;
varying vec3 vSurf;
varying vec2 vSUv;
varying vec3 vWPos;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
gl_Position.z -= aSurf.y * 1.0e-6 * gl_Position.w;
vSurf = aSurf.xyz; vSUv = uv;
vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
${classes ? '#define MZ_MASK_CLASSES' : ''}
${wetGloss ? '#define MZ_WET_GLOSS' : ''}
uniform float uWet;
// part « chaussée ou trottoir » de chaque couche (bitume, trottoir, pavés, peinture) : seules celles-ci se mouillent
const float S_WETL[8] = float[8](1.0, 1.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0);
uniform sampler2DArray uSurfAlb;
uniform sampler2DArray uSurfNrm;
uniform sampler2D uMask;
uniform vec4 uMaskRect;
uniform float uMaskSize;
uniform vec4 uDataRect;
uniform vec4 uOuterW[${MAX_OUTER}];
uniform vec4 uOuterRect;
uniform vec4 uBounds;
uniform float uOverlay;
uniform sampler2D uEdge;
uniform float uEdgeOn;
uniform vec2 uPathFade;
uniform vec2 uLodC;
uniform float uNight;
varying vec3 vSurf;
varying vec2 vSUv;
varying vec3 vWPos;
const float S_INV[8] = float[8](${inv});
const float S_ROUGH[8] = float[8](0.88, 0.86, 0.72, 1.0, 1.0, 0.62, 0.86, 0.8);
// bruit de valeur procédural (bords de classes, terrain hors données) : sans texture, continu d'une tuile à l'autre
float sHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float sVNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(sHash(i), sHash(i + vec2(1.0, 0.0)), f.x), mix(sHash(i + vec2(0.0, 1.0)), sHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// anti-répétition (bande de bord, terrain hors données) : par plaques (bruit), second échantillon tourné et
// mis à une autre échelle, normales ramenées dans le repère du premier ; sAT = part de l'effet (0 : un seul échantillon)
float sAT = 0.0;
const mat2 S_ROT = mat2(0.8, -0.6, 0.6, 0.8);
void sTexAT0(float li, vec2 u, vec2 gx, vec2 gy, out vec3 alb, out vec3 nrm) {
  alb = textureGrad(uSurfAlb, vec3(u, li), gx, gy).rgb; nrm = textureGrad(uSurfNrm, vec3(u, li), gx, gy).xyz;
  if (sAT <= 0.0) return;
  // luminosité basse fréquence du motif (quart de tuile) ramenée à sa moyenne : plus de quadrillage au loin
  float lodLo = log2(float(textureSize(uSurfAlb, 0).x)) - 2.0;
  vec3 lo = textureLod(uSurfAlb, vec3(u, li), lodLo).rgb, mean = textureLod(uSurfAlb, vec3(u, li), 16.0).rgb;
  vec3 flat_ = clamp(mean / max(lo, vec3(0.02)), 0.5, 2.0);
  alb *= mix(vec3(1.0), flat_, 0.85 * sAT);
  // relief du motif adouci (son ombrage répété dessine aussi la trame)
  nrm = mix(nrm, vec3(0.5, 0.5, 1.0), 0.6 * sAT);
  float t = sAT * smoothstep(0.32, 0.68, sVNoise(u * 0.29 + li * 7.1));
  if (t < 0.01) return;
  vec2 u2 = S_ROT * u * 1.17 + vec2(0.37, 0.71);
  vec3 a2 = textureGrad(uSurfAlb, vec3(u2, li), S_ROT * gx * 1.17, S_ROT * gy * 1.17).rgb;
  vec3 n2 = textureGrad(uSurfNrm, vec3(u2, li), S_ROT * gx * 1.17, S_ROT * gy * 1.17).xyz * 2.0 - 1.0;
  n2.xy = transpose(S_ROT) * n2.xy;
  vec3 lo2 = textureLod(uSurfAlb, vec3(u2, li), lodLo).rgb;
  a2 *= mix(vec3(1.0), clamp(mean / max(lo2, vec3(0.02)), 0.5, 2.0), 0.85 * sAT);
  alb = mix(alb, a2, t); nrm = mix(nrm, mix(n2 * 0.5 + 0.5, vec3(0.5, 0.5, 1.0), 0.6 * sAT), t);
}
// au loin (> ~150 m), le motif répété (même filtré) dessine une trame : couleur moyenne de la couche modulée par un
// bruit en coordonnées monde (aucune période)
void sFarAT(float li, vec2 u, inout vec3 alb, inout vec3 nrm) {
  float fd = sAT * smoothstep(120.0, 420.0, distance(vWPos, cameraPosition));
  if (fd <= 0.0) return;
  vec3 mean = textureLod(uSurfAlb, vec3(u, li), 16.0).rgb;
  alb = mix(alb, mean * (0.8 + 0.4 * (sVNoise(vWPos.xz * 0.11) * 0.55 + sVNoise(vWPos.zx * 0.031 + 9.1) * 0.45)), fd);
  nrm = mix(nrm, vec3(0.5, 0.5, 1.0), fd);
}
void sTexAT(float li, vec2 u, vec2 gx, vec2 gy, out vec3 alb, out vec3 nrm) { sTexAT0(li, u, gx, gy, alb, nrm); sFarAT(li, u, alb, nrm); }
// au-delà du rectangle du masque, sur un seul axe : dans un chenal du fleuve prolongé ?
bool sOuterVoid(vec2 p) {
  bool ox = p.x < uOuterRect.x || p.x > uOuterRect.z, oz = p.y < uOuterRect.y || p.y > uOuterRect.w;
  if (ox == oz) return false;
  float side = ox ? (p.x < uOuterRect.x ? 0.0 : 1.0) : (p.y < uOuterRect.y ? 2.0 : 3.0), t = ox ? p.y : p.x;
  for (int i = 0; i < ${MAX_OUTER}; i++) { vec4 c = uOuterW[i]; if (abs(c.x - side) < 0.5 && t > c.y && t < c.z) return true; }
  return false;
}
float sStripe(float x, float duty) {
  float w = fwidth(x), f = fract(x);
  float c = smoothstep(0.0, w, f) * (1.0 - smoothstep(duty, duty + w, f));
  return mix(c, duty, clamp(w * 2.5 - 0.5, 0.0, 1.0));
}
#ifdef MZ_MASK_CLASSES
const int S_CL_LAYER[16] = int[16](${clLayer});
const vec3 S_CL_TINT[16] = vec3[16](${clTint});
const float S_CL_ROUGH[16] = float[16](${clRough});
void sClass(int c, float w, vec2 uv, vec2 gx, vec2 gy, inout vec3 alb, inout vec3 nrm, inout float rough, inout float wet) {
  if (w < 0.004) return;
  int li = S_CL_LAYER[c]; float k = S_INV[li];
  vec3 a, n; sTexAT(float(li), uv * k, gx * k, gy * k, a, n);
  alb += w * a * S_CL_TINT[c];
  nrm += w * n;
  rough += w * S_CL_ROUGH[c];
  wet += w * S_WETL[li];
}
// classe de base : part o donnée au terrain neutre hors des données (cumulée dans wT)
void sClassO(int c, float w, float o, vec2 uv, vec2 gx, vec2 gy, inout vec3 alb, inout vec3 nrm, inout float rough, inout float wet, inout float wT) {
  if (c == ${C_BASE}) { wT += w * o; w *= 1.0 - o; }
  sClass(c, w, uv, gx, gy, alb, nrm, rough, wet);
}
int sClassAt(ivec2 p, ivec2 mx) { return int(texelFetch(uMask, clamp(p, ivec2(0), mx), 0).g * 255.0 + 0.5); }
// distance (texels) du centre d'un texel au bord de sa classe (cartes fines, masks.edgeStamp)
float sEdgeAt(ivec2 p, ivec2 mx) { return texelFetch(uEdge, clamp(p, ivec2(0), mx), 0).r * ${(255 / EDGE_SCALE).toFixed(4)}; }
// distance signée à la classe c dans une maille mixte (+ dans c, - hors de c), interpolée entre les 4 texels : son
// passage par zéro suit l'arête du polygone (droite, lisse) au lieu de l'escalier des texels
float sEdgeS(int c, ivec4 cs, vec4 e, vec4 bw) {
  vec4 sg = vec4(cs.x == c ? 1.0 : -1.0, cs.y == c ? 1.0 : -1.0, cs.z == c ? 1.0 : -1.0, cs.w == c ? 1.0 : -1.0);
  return dot(bw, e * sg);
}
#endif`)
      .replace('#include <map_fragment>', `
float sLayer = floor(vSurf.x + 0.5);
float sMode = floor(vSurf.z + 0.5);
vec2 sUv = sMode == 1.0 ? vSUv : vWPos.xz;
vec3 sAlb; vec3 sN; float sRough; float sWet = 0.0;
float sMacro = texture(uSurfAlb, vec3(vWPos.xz * 0.0041, 7.0)).g * texture(uSurfAlb, vec3(vWPos.zx * 0.019, 7.0)).g;
sMacro = clamp(0.62 + sMacro * 0.6, 0.75, 1.15);
if (sLayer > 7.5) {
  vec2 mUv = (vWPos.xz - uMaskRect.xy) * uMaskRect.zw;
  // hors du rectangle du masque : ni évidement ni classe relue au bord (ClampToEdge prolongerait le fleuve à l'infini)
  bool mIn = mUv.x >= 0.0 && mUv.y >= 0.0 && mUv.x <= 1.0 && mUv.y <= 1.0;
  // au-delà de l'emprise des données : terrain neutre au lieu du sol urbain
  vec2 sOd = max(uDataRect.xy - vWPos.xz, vWPos.xz - uDataRect.zw);
  float sOut = smoothstep(10.0, 140.0, max(sOd.x, sOd.y));
  // terrain hors données : herbe ternie et plaques de terre (bruit à grande échelle)
  float sTn = sOut > 0.0 ? 0.7 * smoothstep(0.52, 0.85, sVNoise(vWPos.xz * 0.0045) * 0.7 + sVNoise(vWPos.zx * 0.021) * 0.3) : 0.0;
  // bande au-delà des données (tuiles de remplissage, terrain) : textures sans motif répété
  vec2 sBd = max(uBounds.xy - vWPos.xz, vWPos.xz - uBounds.zw);
  float sBand = smoothstep(0.0, 80.0, max(sBd.x, sBd.y));
  sAT = max(sBand, sOut);
  if (!mIn && sOuterVoid(vWPos.xz)) discard;
#ifdef MZ_MASK_CLASSES
  if (mIn && textureLod(uMask, mUv, 0.0).r > 0.42) discard;
  // bords de classes : fondu sur tout le texel (au lieu d'une marche de 0,36 texel), bord déplacé d'un bruit
  // (± 0,45 texel, grain ≈ 2,5 m, en coordonnées monde : identique d'une tuile fine à l'autre) pour casser l'escalier
  // estompé quand le texel tombe sous la taille du pixel (sol lointain, carte grossière) : pas de scintillement
  vec2 mp0 = mUv * uMaskSize - 0.5;
  float sTx = max(length(dFdx(mp0)), length(dFdy(mp0))); // texels par pixel
  // cartes fines : champ de distance aux bords (pas de bruit de bord) ; carte grossière : fondu + bruit
  bool sEd = uEdgeOn > 0.5;
  float sJa = sEd ? 0.0 : 0.9 * (1.0 - smoothstep(0.3, 0.8, sTx));
  vec2 sJit = vec2(0.0);
  if (sJa > 0.0) sJit = (vec2(sVNoise(vWPos.xz * 0.4), sVNoise(vWPos.zx * 0.4 + 31.7)) - 0.5) * sJa;
  vec2 mp = mp0 + sJit, mf = sEd ? fract(mp) : smoothstep(0.0, 1.0, fract(mp));
  ivec2 mi = ivec2(floor(mp)), mx = ivec2(int(uMaskSize) - 1);
  // surcouche d'allées (cartes fines) : champ de distance filtré (bords droits), classe du texel voisin le plus proche
  float ovD = (textureLod(uMask, mUv, 0.0).b * 255.0 - ${OV_ZERO}.0) / ${OV_SCALE}.0;
  float ovAa = clamp(fwidth(ovD) * 0.75, 0.03, 4.0);
  float ovW = uOverlay * (1.0 - smoothstep(-ovAa, ovAa, ovD));
  int ovC = ${C_GRAVEL};
  if (ovW > 0.002) {
    ivec2 oi = ivec2(floor(mp0)); float ob = 2.0;
    for (int q = 0; q < 4; q++) { vec4 tq = texelFetch(uMask, clamp(oi + ivec2(q & 1, q >> 1), ivec2(0), mx), 0); if (tq.b < ob) { ob = tq.b; ovC = int(tq.a * 255.0 + 0.5); } }
    if (ovC == ${C_GRAVEL}) ovW *= 1.0 - smoothstep(uPathFade.x, uPathFade.y, distance(vWPos.xz, uLodC));
  }
  float kc = 1.0 - ovW;
  int c00 = ${C_BASE}, c10 = ${C_BASE}, c01 = ${C_BASE}, c11 = ${C_BASE};
  if (mIn) { c00 = sClassAt(mi, mx); c10 = sClassAt(mi + ivec2(1, 0), mx); c01 = sClassAt(mi + ivec2(0, 1), mx); c11 = sClassAt(mi + ivec2(1, 1), mx); }
  vec2 gx = dFdx(sUv), gy = dFdy(sUv);
  sAlb = vec3(0.0); sN = vec3(0.0); sRough = 0.0; float wT = 0.0;
  bool sUni = c00 == c10 && c00 == c01 && c00 == c11;
  // maille mixte d'une carte fine : distances au bord des 4 texels (2,55 = pas de distance : fondu ci-dessous, cas rare)
  vec4 e = vec4(9.0);
  if (sEd && !sUni) e = vec4(sEdgeAt(mi, mx), sEdgeAt(mi + ivec2(1, 0), mx), sEdgeAt(mi + ivec2(0, 1), mx), sEdgeAt(mi + ivec2(1, 1), mx));
  if (sUni) sClassO(c00, kc, sOut, sUv, gx, gy, sAlb, sN, sRough, sWet, wT);
  else if (max(max(e.x, e.y), max(e.z, e.w)) < 2.0) {
    ivec4 cs = ivec4(c00, c10, c01, c11);
    vec4 bw = vec4((1.0 - mf.x) * (1.0 - mf.y), mf.x * (1.0 - mf.y), (1.0 - mf.x) * mf.y, mf.x * mf.y);
    // anticrénelage : ± 0,75 pixel (en texels), sur l'écart à la classe concurrente la plus proche (= 2 s à 2 classes)
    float aa = clamp(1.5 * sTx, 0.04, 4.0);
    // une distance par classe distincte (les répétitions ne comptent pas) ; chaque classe l'emporte là où sa distance
    // dépasse celle de toutes les autres (2 classes : bord = passage par zéro ; 3 ou 4 : partage sans trou)
    vec4 sv = vec4(sEdgeS(c00, cs, e, bw), c10 != c00 ? sEdgeS(c10, cs, e, bw) : -1e3,
                   c01 != c00 && c01 != c10 ? sEdgeS(c01, cs, e, bw) : -1e3, c11 != c00 && c11 != c10 && c11 != c01 ? sEdgeS(c11, cs, e, bw) : -1e3);
    float m1 = max(max(sv.x, sv.y), max(sv.z, sv.w));
    // plus grande des autres : m1 pour toutes sauf la première maximale, la deuxième plus grande pour elle
    float m2 = max(max(sv.x < m1 ? sv.x : -1e3, sv.y < m1 ? sv.y : -1e3), max(sv.z < m1 ? sv.z : -1e3, sv.w < m1 ? sv.w : -1e3));
    vec4 mo = vec4(sv.x >= m1 ? m2 : m1, sv.y >= m1 ? m2 : m1, sv.z >= m1 ? m2 : m1, sv.w >= m1 ? m2 : m1);
    vec4 wv = smoothstep(vec4(-aa), vec4(aa), sv - mo);
    float w0 = wv.x, w1 = wv.y, w2 = wv.z, w3 = wv.w;
    float ws = kc / max(w0 + w1 + w2 + w3, 1e-4);
    sClassO(c00, w0 * ws, sOut, sUv, gx, gy, sAlb, sN, sRough, sWet, wT); sClassO(c10, w1 * ws, sOut, sUv, gx, gy, sAlb, sN, sRough, sWet, wT);
    sClassO(c01, w2 * ws, sOut, sUv, gx, gy, sAlb, sN, sRough, sWet, wT); sClassO(c11, w3 * ws, sOut, sUv, gx, gy, sAlb, sN, sRough, sWet, wT);
  } else {
    if (sEd) mf = smoothstep(0.0, 1.0, mf); // carte fine, maille sans champ : fondu sur le texel (sans bruit de bord)
    sClassO(c00, kc * (1.0 - mf.x) * (1.0 - mf.y), sOut, sUv, gx, gy, sAlb, sN, sRough, sWet, wT); sClassO(c10, kc * mf.x * (1.0 - mf.y), sOut, sUv, gx, gy, sAlb, sN, sRough, sWet, wT);
    sClassO(c01, kc * (1.0 - mf.x) * mf.y, sOut, sUv, gx, gy, sAlb, sN, sRough, sWet, wT); sClassO(c11, kc * mf.x * mf.y, sOut, sUv, gx, gy, sAlb, sN, sRough, sWet, wT);
  }
  sClass(ovC, ovW, sUv, gx, gy, sAlb, sN, sRough, sWet);
  if (wT > 0.0) { sClass(${C_OUTSIDE}, wT * (1.0 - sTn), sUv, gx, gy, sAlb, sN, sRough, sWet); sClass(${C_OUTSIDE2}, wT * sTn, sUv, gx, gy, sAlb, sN, sRough, sWet); }
  if (sN.z < 0.2) sN = vec3(0.5, 0.5, 1.0);
  // végétation et champs : variation à grande échelle supplémentaire (et plus ample sur le terrain hors données)
  sAlb *= 0.84 + 0.32 * texture(uSurfAlb, vec3(vWPos.xz * 0.011, 7.0)).g;
#else
  vec4 m = mIn ? textureLod(uMask, mUv, 0.0) : vec4(0.0);
  if (m.r > 0.42) discard;
  // V et B : distance signée au bord près des bords (masks.legacyEdges : 128 + d · LEG_SCALE, d en texels), filtrée
  // en ligne droite ; fondu de ± 0,12 texel (comme l'ancien seuil 0,38-0,62 sur la couverture), plus large au loin
  // (anticrénelage : texel plus petit que le pixel)
  vec2 mdg = (m.gb * 255.0 - 128.0) / ${LEG_SCALE}.0;
  vec2 mpL = mUv * uMaskSize;
  float maa = clamp(0.75 * max(length(dFdx(mpL)), length(dFdy(mpL))), 0.12, 1.5);
  float mg = smoothstep(-maa, maa, mdg.x), mb = smoothstep(-maa, maa, mdg.y);
  float wGrass = mg * (1.0 - mb), wGrav = mg * mb, wPlaza = mb * (1.0 - mg), wBase = (1.0 - mg) * (1.0 - mb);
  // hors des données : le sol urbain devient un terrain neutre (herbe ternie)
  float wT = wBase * sOut; wBase -= wT;
  vec2 gx = dFdx(sUv), gy = dFdy(sUv);
  vec3 a1, n1, a2, n2, a3, n3, a4, n4;
  sTexAT(1.0, sUv * S_INV[1], gx * S_INV[1], gy * S_INV[1], a1, n1); sTexAT(2.0, sUv * S_INV[2], gx * S_INV[2], gy * S_INV[2], a2, n2);
  sTexAT(3.0, sUv * S_INV[3], gx * S_INV[3], gy * S_INV[3], a3, n3); sTexAT(4.0, sUv * S_INV[4], gx * S_INV[4], gy * S_INV[4], a4, n4);
  sAlb = a1 * vec3(0.9, 0.9, 0.9) * wBase + a2 * wPlaza
       + a3 * (wGrass + wT * (1.0 - sTn) * vec3(${CLASSES[C_OUTSIDE].slice(1, 4).map((v) => f(v)).join(', ')}))
       + a4 * (wGrav + wT * sTn * vec3(${CLASSES[C_OUTSIDE2].slice(1, 4).map((v) => f(v)).join(', ')}));
  sN = n1 * wBase + n2 * wPlaza + n3 * (wGrass + wT * (1.0 - sTn)) + n4 * (wGrav + wT * sTn);
  sRough = 0.86 * wBase + 0.72 * wPlaza + 1.0 * (wGrass + wGrav + wT);
  sWet = wBase + wPlaza;
  // herbe : variation large échelle supplémentaire (plus ample sur le terrain hors données)
  sAlb *= mix(1.0, 0.8 + 0.4 * texture(uSurfAlb, vec3(vWPos.xz * 0.011, 7.0)).g, wGrass + wT);
#endif
  // bande au-delà des données (sol urbain des tuiles de remplissage) : plaques plus claires ou plus sombres à ~50 m
  if (sBand > 0.0) sAlb *= mix(1.0, 0.86 + 0.28 * sVNoise(vWPos.xz * 0.021 + 5.3), sBand * (1.0 - sOut));
  // terrain hors données : couleur ternie (désaturée) et variation de teinte à grande échelle (pas de motif répété)
  if (sOut > 0.0) {
    float sV = sVNoise(vWPos.xz * 0.0019) * 0.6 + sVNoise(vWPos.zx * 0.0083) * 0.4;
    sAlb = mix(sAlb, vec3(dot(sAlb, vec3(0.3, 0.59, 0.11))), 0.35 * sOut) * mix(1.0, 0.72 + 0.56 * sV, sOut);
  }
} else {
  int li = int(sLayer);
  vec3 tc = vec3(sUv * S_INV[li], sLayer);
  sAlb = texture(uSurfAlb, tc).rgb;
  sN = texture(uSurfNrm, tc).xyz;
  sRough = S_ROUGH[li];
  sWet = sMode == 1.0 ? 0.0 : S_WETL[li];
}
sAlb *= sMacro;
// chaussée mouillée (contrat v7) : plus sombre ; plus lisse en qualités moyenne et haute (reflets par l'éclairage existant)
float sWetK = clamp(uWet * sWet, 0.0, 1.0);
sAlb *= 1.0 - 0.28 * sWetK;
sN = sN * 2.0 - 1.0;
`)
      .replace('#include <color_fragment>', `
if (sMode > 1.5) {
  float cov = sMode < 2.5 ? sStripe(vSUv.y, 0.46) : sStripe(vSUv.x, 0.5);
  if (sMode > 3.5) cov = 1.0;
  vec3 paint = texture(uSurfAlb, vec3(vWPos.xz * S_INV[5], 5.0)).rgb * vColor.rgb;
  diffuseColor.rgb *= mix(sAlb, paint, cov);
  sRough = mix(sRough, 0.6, cov);
} else {
  diffuseColor.rgb *= sAlb * vColor.rgb;
}
`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
#ifdef MZ_WET_GLOSS
sRough *= 1.0 - 0.7 * sWetK;
#endif
roughnessFactor = sRough;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.72, 0.45) * (0.075 * uNight);
if (sMode > 4.5) totalEmissiveRadiance += vColor.rgb * 2.2;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition);
  vec2 st0 = dFdx(sUv), st1 = dFdy(sUv);
  vec3 q1p = cross(q1, normal), q0p = cross(normal, q0);
  vec3 sT = q1p * st0.x + q0p * st1.x, sB = q1p * st0.y + q0p * st1.y;
  float det = max(dot(sT, sT), dot(sB, sB));
  float sc = det == 0.0 ? 0.0 : inversesqrt(det);
  normal = normalize(mat3(sT * sc, sB * sc, normal) * sN);
}`);
  };
  mat.customProgramCacheKey = () => 'mz-surface' + (classes ? '-c' : '') + (wetGloss ? '-w' : '');
  return mat;
}
