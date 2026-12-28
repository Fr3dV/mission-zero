// Jet d'eau continu (lance, canon de la grande échelle) : un ruban face à la caméra le long de l'arc balistique, dessiné en
// deux couches (brume autour, eau au cœur), et la gerbe qui éclate sur la façade (une corolle ouverte vers la rue). L'eau
// défile dans les shaders ; rien n'est alloué par image, deux appels de rendu.
//
// createWaterJets(THREE, scene, { uT, uNoise, uNight }, max) -> { add(fx, fy, fz, arc, seed, head, tail, width), flush(), count, meshes, dispose() }
//   add(…, tx, ty, tz, nx, nz, éclat) : point touché, normale du mur, force de la gerbe 0..1.
//   arc : firepure.js jetArc ; head, tail 0..1 : part de l'arc déjà atteinte par l'eau, part déjà quittée (jet coupé).
import { GRAV } from './firepure.js';

const SEGS = 48;
const VERT = /* glsl */`
attribute vec4 iA;   // sortie de la lance x, y, z ; durée de vol
attribute vec4 iB;   // vitesse à la sortie x, y, z ; graine
attribute vec4 iC;   // tête, queue, largeur, couche (0 brume, 1 cœur)
varying vec4 vJ; varying float vL, vF;
#include <fog_pars_vertex>
void main() {
  float s = position.y, u = mix(iC.y, iC.x, s), tm = u * iA.w;
  vec3 g = vec3(0.0, -${GRAV.toFixed(2)}, 0.0), p = iA.xyz + iB.xyz * tm + 0.5 * g * tm * tm, d = normalize(iB.xyz + g * tm);
  vec3 side = cross(d, normalize(cameraPosition - p)); side /= max(length(side), 0.05);
  float len = length(iB.xyz) * iA.w;
  // serré à la buse, il s'évase, puis s'ouvre en gerbe sur le dernier mètre
  float w = 0.052 + 0.022 * u * len + 0.17 * u * u + 0.18 * smoothstep(1.0 - 1.1 / max(len, 1.2), 1.0, u);
  w *= iC.z * (iC.w > 0.5 ? 1.0 : 2.5);
  p += side * position.x * 2.0 * w;
  vJ = vec4(position.x * 2.0, u * len, u, iB.w); vL = iC.w;
  vF = iC.y > 0.0 ? smoothstep(0.0, 0.45, u - iC.y) * (1.0 - smoothstep(0.05, 0.55, iC.y)) : 1.0; // jet coupé : la queue s'effiloche et pâlit
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const FRAG = /* glsl */`
uniform sampler2D uNoise; uniform float uT, uNight;
varying vec4 vJ; varying float vL, vF;
#include <fog_pars_fragment>
void main() {
  float x = vJ.x, l = vJ.y, u = vJ.z, s = vJ.w * 13.0;
  float n1 = texture2D(uNoise, vec2(x * 0.16 + s, l * 0.085 - uT * 1.55)).r;
  float n2 = texture2D(uNoise, vec2(x * 0.42 - s, l * 0.21 - uT * 3.1)).r;
  float n = n1 * 0.55 + n2 * 0.45, ax = abs(x);
  vec3 c; float a;
  if (vL > 0.5) {
    // cœur : plein et bleu à la buse, déchiré plus loin ; longs filets blancs qui filent dans le jet
    float st = texture2D(uNoise, vec2(x * 0.62 + s, l * 0.040 - uT * 1.25)).r, s2 = texture2D(uNoise, vec2(x * 1.35 - s, l * 0.075 - uT * 2.2)).r;
    float edge = 1.0 - ax * (1.0 + 0.2 * u) + (n * 0.6 + st * 0.4 - 0.5) * (0.35 + 1.5 * u);
    a = smoothstep(0.04, 0.30, edge) * mix(0.98, 0.86, u);
    float hot = smoothstep(0.40, 0.66, st * 0.55 + s2 * 0.45 + (1.0 - ax) * 0.12 * (1.0 - u));
    c = mix(vec3(0.07, 0.30, 0.66), vec3(0.34, 0.66, 0.96), smoothstep(0.05, 0.7, edge));
    c = mix(c, vec3(1.10, 1.17, 1.22), hot * (0.70 + 0.30 * smoothstep(0.0, 0.3, u)));
  } else {
    a = pow(max(1.0 - ax, 0.0), 1.5) * (0.10 + 0.46 * u) * smoothstep(0.25, 0.75, n + 0.20);
    c = mix(vec3(0.62, 0.80, 0.98), vec3(0.98, 1.02, 1.06), n);
  }
  a *= vF * smoothstep(1.0 - vF, 1.3 - vF, n + 0.3);
  if (a < 0.006) discard;
  gl_FragColor = vec4(c * (1.0 - 0.52 * uNight), a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

// Gerbe : corolle (rayons × couronnes) posée sur le mur, ouverte vers la rue, qui retombe ; les filets fuient vers le bord.
const RINGS = 5, SPOKES = 22;
const SPLASH_VERT = /* glsl */`
attribute vec4 iA;   // point touché x, y, z ; graine
attribute vec4 iB;   // normale x, z ; rayon (m) ; force 0..1
varying vec3 vQ; varying vec2 vS;
#include <fog_pars_vertex>
void main() {
  float r = position.z, R = iB.z * (0.75 + 0.25 * iB.w);
  vec3 n = vec3(iB.x, 0.0, iB.y), t = vec3(iB.y, 0.0, -iB.x);
  vec3 p = iA.xyz + (t * position.x + vec3(0.0, position.y, 0.0)) * r * R + n * (0.05 + 0.62 * r * (1.0 - 0.35 * r)) * R * 0.75;
  p.y += R * (0.10 * r - 0.42 * r * r);
  vQ = vec3(position.xy, r); vS = vec2(iA.w, iB.w);
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const SPLASH_FRAG = /* glsl */`
uniform sampler2D uNoise; uniform float uT, uNight;
varying vec3 vQ; varying vec2 vS;
#include <fog_pars_fragment>
void main() {
  vec2 d = vQ.xy / max(length(vQ.xy), 0.001); float r = vQ.z, s = vS.x * 11.0;
  float n1 = texture2D(uNoise, vec2(d.x * 0.92 + d.y * 0.47 + s, r * 0.26 - uT * 1.05 + d.y * 0.4)).r;
  float n2 = texture2D(uNoise, vec2(d.x * 1.9 - d.y * 1.3 - s, r * 0.55 - uT * 1.9 - d.x * 0.7)).r;
  float n = n1 * 0.5 + n2 * 0.5;
  float q = 1.0 - r, a = (smoothstep(0.34 + 0.14 * r, 0.92, n + 0.24 * q * q) * 0.60 + 0.20 * q * q) * (1.0 - smoothstep(0.15, 0.95, r)) * vS.y;
  if (a < 0.006) discard;
  vec3 c = mix(vec3(0.46, 0.72, 0.98), vec3(1.10, 1.16, 1.22), smoothstep(0.35, 0.7, n + 0.25 * (1.0 - r)));
  gl_FragColor = vec4(c * (1.0 - 0.52 * uNight), a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export function createWaterJets(THREE, scene, uniforms, max = 8) {
  const N = max * 2, geo = new THREE.InstancedBufferGeometry(), pos = new Float32Array((SEGS + 1) * 6), idx = [];
  for (let i = 0; i <= SEGS; i++) { pos.set([-0.5, i / SEGS, 0, 0.5, i / SEGS, 0], i * 6); if (i < SEGS) idx.push(2 * i, 2 * i + 1, 2 * i + 3, 2 * i, 2 * i + 3, 2 * i + 2); }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setIndex(idx);
  const at = () => new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4).setUsage(THREE.DynamicDrawUsage), A = at(), B = at(), C = at();
  geo.setAttribute('iA', A); geo.setAttribute('iB', B); geo.setAttribute('iC', C); geo.instanceCount = 0;
  const mat = new THREE.ShaderMaterial({ uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog]), vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide });
  Object.assign(mat.uniforms, uniforms);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'evenements:jets'; mesh.frustumCulled = false; mesh.renderOrder = 25; mesh.castShadow = mesh.receiveShadow = false; mesh.visible = false;
  scene.add(mesh);
  // gerbes
  const sg = new THREE.InstancedBufferGeometry(), sp = [], si = [], W = SPOKES + 1;
  for (let j = 0; j <= RINGS; j++) for (let i = 0; i < W; i++) { const a = i / SPOKES * Math.PI * 2; sp.push(Math.cos(a), Math.sin(a), j / RINGS); if (j < RINGS && i < SPOKES) { const q = j * W + i; si.push(q, q + W, q + 1, q + 1, q + W, q + W + 1); } }
  sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(sp), 3)); sg.setIndex(si);
  const st = () => new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage), SA = st(), SB = st();
  sg.setAttribute('iA', SA); sg.setAttribute('iB', SB); sg.instanceCount = 0;
  const sm = new THREE.ShaderMaterial({ uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog]), vertexShader: SPLASH_VERT, fragmentShader: SPLASH_FRAG, transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide });
  Object.assign(sm.uniforms, uniforms);
  const splash = new THREE.Mesh(sg, sm);
  splash.name = 'evenements:gerbes'; splash.frustumCulled = false; splash.renderOrder = 25; splash.castShadow = splash.receiveShadow = false; splash.visible = false;
  scene.add(splash);
  let n = 0, m = 0;
  return {
    meshes: [mesh, splash],
    get count() { return geo.instanceCount / 2; },
    add(x, y, z, arc, seed, head, tail, width, tx, ty, tz, nx, nz, burst) {
      if (n + 2 > N || !(head > tail)) return;
      if (burst > 0.01 && m < max) { const o = m++ * 4, a = SA.array, b = SB.array; a[o] = tx; a[o + 1] = ty; a[o + 2] = tz; a[o + 3] = seed; b[o] = nx; b[o + 1] = nz; b[o + 2] = 0.55 + 0.75 * width; b[o + 3] = burst; }
      for (let k = 0; k < 2; k++) {
        const o = n++ * 4, a = A.array, b = B.array, c = C.array;
        a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = arc.T;
        b[o] = arc.vx; b[o + 1] = arc.vy; b[o + 2] = arc.vz; b[o + 3] = seed;
        c[o] = head; c[o + 1] = tail; c[o + 2] = width; c[o + 3] = k;
      }
    },
    flush() {
      geo.instanceCount = n; mesh.visible = n > 0; if (n) A.needsUpdate = B.needsUpdate = C.needsUpdate = true; n = 0;
      sg.instanceCount = m; splash.visible = m > 0; if (m) SA.needsUpdate = SB.needsUpdate = true; m = 0;
    },
    dispose() { mesh.removeFromParent(); geo.dispose(); mat.dispose(); splash.removeFromParent(); sg.dispose(); sm.dispose(); },
  };
}
