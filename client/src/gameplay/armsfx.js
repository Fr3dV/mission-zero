// Effets des missions armées : pichenettes sonores, éclats, peinture, filets, étoiles, ronflements, bruits rendus.
// Quatre appels de dessin au plus pour TOUT, réserves fixes, rien d'alloué par image, aucune lumière dynamique :
//   particules (panneaux face à la caméra), disques orientés (ondes et taches de peinture), traits, filets.
// Transparence prémultipliée : une même réserve sert aux lueurs (additives) et à la matière (opaque), particule par particule.
//
// createArmsFx(g) -> {
//   tracer(x0,y0,z0, x1,y1,z1, color)            trait de pichenette et ses anneaux de son
//   muzzle(obj3d, color)                         éclat à la bouche de l'outil (avant = −Z de l'objet)
//   impact(x,y,z, nx,ny,nz, mat)                 mat : 'pierre' | 'bois' | 'metal' | 'sol' | 'eau' | 'foe'
//   splat(x,y,z, nx,ny,nz, color)                tache de peinture qui reste
//   smear(x,y,z, nx,ny,nz, color, gx,gy,gz)      peinture sur un adversaire : éclaboussure brève et tache au sol
//   stars(x,y,z), zzz(x,y,z), puff(x,y,z,n)      étoiles qui tournent, ronflement (à rappeler toutes les ~1,2 s), bouffée
//   note(x,y,z, tx,ty,tz)                        bruit rendu : une note lumineuse qui s'envole vers (tx, ty, tz)
//   net(obj3d|null, x,y,z, r, life, haut)        filet posé sur un adversaire (suit obj3d s'il est donné) ; haut = sa hauteur (m), sinon 1,35 r
//   flyNet(x,y,z, dx,dy,dz, r, spin)             filet en vol, pour CETTE image
//   ball(x,y,z, r, color)                        boule de peinture en vol, pour CETTE image
//   ring(x,y,z, r, color, sec)                   onde au sol
//   glyph(x,y,z, size, color, a, bubble)         note lumineuse (dans sa bulle), pour CETTE image
//   mark(x,y,z, color)                           repère au-dessus d'un voleur, lisible de loin, pour CETTE image
//   pop(x,y,z, color, soft), sparkle(x,y,z,color,dt)  bulle qui éclate, traînée d'étincelles
//   target(x,y,z, size, k)                       cible vert citron : « visez ici, maintenant » (k 0..1 = temps restant), pour CETTE image
//   steam(x,y,z, vx,vz), fountain(x,y,z)         jet de vapeur, gerbe de notes ; bouquet(x,y,z,color) : fusée de fête
//   update(dt), clear(), dispose(), stats
// }
import { TOOLS } from '@shared/arms.js';

const T = { puff: 0, dot: 1, star: 2, note: 3, zed: 4, chip: 5, ball: 6, flash: 7, ring: 8, wave: 9, sp1: 10, sp2: 11, sp3: 12, swirl: 13, disc: 14, streak: 15 };
const N = 4, G = 9.8;

function makeAtlas(THREE) {
  const S = 128, cv = document.createElement('canvas'); cv.width = cv.height = S * N;
  const g = cv.getContext('2d');
  let q = 5; const r = () => { q = (q * 16807) % 2147483647; return q / 2147483647; };
  const cell = (i, fn) => { g.save(); g.translate((i % N) * S, Math.floor(i / N) * S); g.beginPath(); g.rect(1, 1, S - 2, S - 2); g.clip(); g.translate(S / 2, S / 2); g.lineJoin = g.lineCap = 'round'; fn(); g.restore(); };
  const rad = (r0, r1, st) => { const a = g.createRadialGradient(0, 0, r0, 0, 0, r1); for (const [p, c] of st) a.addColorStop(p, c); g.fillStyle = a; g.fillRect(-S / 2, -S / 2, S, S); };
  const W = (a) => `rgba(255,255,255,${a})`;
  cell(T.puff, () => { for (let k = 0; k < 9; k++) { const a = r() * 6.28, d = r() * 20; g.save(); g.translate(Math.cos(a) * d, Math.sin(a) * d); rad(0, 24 + r() * 14, [[0, W(0.4)], [0.6, W(0.2)], [1, W(0)]]); g.restore(); } });
  cell(T.dot, () => rad(0, 58, [[0, W(1)], [0.18, W(0.85)], [0.45, W(0.25)], [1, W(0)]]));
  const star = (R, k) => { g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, d = i % 2 ? R * k : R; g.lineTo(Math.cos(a) * d, Math.sin(a) * d); } g.closePath(); };
  cell(T.star, () => { star(46, 0.52); g.lineWidth = 16; g.strokeStyle = '#4a3208'; g.stroke(); g.lineWidth = 7; g.strokeStyle = '#fff'; g.stroke(); g.fillStyle = '#fff'; g.fill(); });
  const note = () => { g.beginPath(); g.ellipse(-20, 30, 17, 12, -0.45, 0, 6.29); g.ellipse(26, 22, 17, 12, -0.45, 0, 6.29); g.moveTo(-5, 27); g.lineTo(-5, -34); g.lineTo(41, -42); g.lineTo(41, 18); };
  cell(T.note, () => { note(); g.lineWidth = 17; g.strokeStyle = '#1c2440'; g.stroke(); g.lineWidth = 9; g.strokeStyle = '#fff'; g.stroke(); g.fillStyle = '#fff'; g.beginPath(); g.ellipse(-20, 30, 17, 12, -0.45, 0, 6.29); g.fill(); g.beginPath(); g.ellipse(26, 22, 17, 12, -0.45, 0, 6.29); g.fill(); });
  cell(T.zed, () => { const z = () => { g.beginPath(); g.moveTo(-26, -30); g.lineTo(26, -30); g.lineTo(-26, 30); g.lineTo(26, 30); }; z(); g.lineWidth = 34; g.strokeStyle = '#1c2440'; g.stroke(); z(); g.lineWidth = 17; g.strokeStyle = '#fff'; g.stroke(); });
  cell(T.chip, () => { g.fillStyle = '#fff'; g.beginPath(); g.moveTo(-30, -14); g.lineTo(4, -34); g.lineTo(34, 2); g.lineTo(8, 32); g.lineTo(-24, 18); g.fill(); });
  cell(T.ball, () => { g.fillStyle = '#d8d8d8'; g.beginPath(); g.arc(0, 0, 46, 0, 6.29); g.fill(); g.save(); g.clip(); g.translate(-14, -16); rad(0, 66, [[0, '#fff'], [0.45, '#e9e9e9'], [1, '#8d8d8d']]); g.restore(); g.fillStyle = '#fff'; g.beginPath(); g.ellipse(-17, -19, 11, 7, -0.7, 0, 6.29); g.fill(); });
  cell(T.flash, () => { g.beginPath(); for (let i = 0; i < 16; i++) { const a = (i * Math.PI) / 8, d = i % 2 ? 17 : i % 4 ? 46 : 60; g.lineTo(Math.cos(a) * d, Math.sin(a) * d); } g.closePath(); g.fillStyle = W(0.85); g.shadowColor = '#fff'; g.shadowBlur = 12; g.fill(); g.shadowBlur = 0; rad(0, 40, [[0, W(1)], [0.5, W(0.6)], [1, W(0)]]); });
  cell(T.ring, () => { g.lineWidth = 7; g.strokeStyle = '#fff'; g.shadowColor = '#fff'; g.shadowBlur = 9; g.beginPath(); g.arc(0, 0, 50, 0, 6.29); g.stroke(); });
  cell(T.wave, () => rad(20, 62, [[0, W(0)], [0.55, W(0.1)], [0.86, W(0.95)], [0.93, W(0.75)], [1, W(0)]]));
  // taches de peinture : pâté central, bras et gouttes projetées
  for (const t of [T.sp1, T.sp2, T.sp3]) cell(t, () => {
    g.fillStyle = '#fff'; g.strokeStyle = '#fff';
    const n = 11 + Math.floor(r() * 4), pts = [];
    for (let i = 0; i < n; i++) { const a = (i / n) * 6.283 + r() * 0.3, d = 24 + r() * 9; pts.push([Math.cos(a) * d, Math.sin(a) * d, a]); }
    g.beginPath(); for (let i = 0; i < n; i++) { const p = pts[i], u = pts[(i + 1) % n]; const mx = (p[0] + u[0]) / 2, my = (p[1] + u[1]) / 2; i ? g.quadraticCurveTo(p[0], p[1], mx, my) : g.moveTo(mx, my); } g.quadraticCurveTo(pts[0][0], pts[0][1], (pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2); g.fill();
    for (const p of pts) if (r() < 0.75) { const d = 36 + r() * 19, c = Math.cos(p[2]), s = Math.sin(p[2]); g.lineWidth = 3 + r() * 5; g.beginPath(); g.moveTo(c * 20, s * 20); g.lineTo(c * d, s * d); g.stroke(); g.beginPath(); g.arc(c * d, s * d, 3 + r() * 4, 0, 6.29); g.fill(); }
    for (let i = 0; i < 6; i++) { const a = r() * 6.28, d = 44 + r() * 14; g.beginPath(); g.arc(Math.cos(a) * d, Math.sin(a) * d, 1.5 + r() * 2.5, 0, 6.29); g.fill(); }
  });
  cell(T.swirl, () => { g.lineWidth = 8; g.strokeStyle = '#fff'; g.beginPath(); for (let i = 0; i < 70; i++) { const a = i * 0.24, d = 5 + i * 0.62; g.lineTo(Math.cos(a) * d, Math.sin(a) * d); } g.stroke(); });
  cell(T.disc, () => rad(0, 60, [[0, W(1)], [0.86, W(1)], [1, W(0)]]));
  cell(T.streak, () => { const a = g.createLinearGradient(0, -60, 0, 60); a.addColorStop(0, W(0)); a.addColorStop(0.7, W(0.9)); a.addColorStop(1, W(0)); g.fillStyle = a; g.beginPath(); g.ellipse(0, 0, 9, 60, 0, 0, 6.29); g.fill(); });
  const tex = new THREE.CanvasTexture(cv);
  tex.flipY = false; tex.colorSpace = THREE.SRGBColorSpace; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.anisotropy = 4;
  return tex;
}
/** Trame du filet (répétée sur le dôme) : mailles en losange, nœuds. */
function makeNetTexture(THREE, low) {
  const S = 256, cv = document.createElement('canvas'); cv.width = cv.height = S; const g = cv.getContext('2d');
  g.clearRect(0, 0, S, S);
  const n = 4, c = S / n;
  for (const [w, col] of [[14, '#8a5a14'], [8, '#ffe2a0']]) {
    g.lineWidth = w; g.strokeStyle = col; g.lineCap = 'round';
    for (let i = -n; i <= n * 2; i++) { g.beginPath(); g.moveTo(i * c, 0); g.lineTo((i + n) * c, S); g.stroke(); g.beginPath(); g.moveTo(i * c, 0); g.lineTo((i - n) * c, S); g.stroke(); }
  }
  g.fillStyle = '#fff2cc'; for (let y = 0; y <= n * 2; y++) for (let x = 0; x <= n; x++) { g.beginPath(); g.arc((x + (y & 1) * 0.5) * c, (y * c) / 2, 9, 0, 6.29); g.fill(); }
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.repeat.set(low ? 5 : 6, 2.2);
  return t;
}

const FOG_V = '#include <fog_pars_vertex>', FRAG = /* glsl */`
uniform sampler2D uTex; uniform float uAmb;
varying vec2 vUv; varying vec4 vCol; varying float vAdd;
#include <fog_pars_fragment>
void main() {
  vec4 t = texture2D(uTex, vUv);
  float a = t.a * vCol.a;
  if (a < 0.004) discard;
  // matière : éclairée par l'heure (uAmb) ; lueur (vAdd = 1) : couleur pleine, ajoutée à l'image
  gl_FragColor = vec4(t.rgb * vCol.rgb * mix(uAmb, 1.0, vAdd), a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    #else
      float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(fogColor, vec3(0.0), vAdd), fogFactor);
  #endif
  gl_FragColor.rgb *= gl_FragColor.a;
  gl_FragColor.a *= 1.0 - vAdd;
}`;
const TILE_UV = `vUv = (uv + vec2(mod(tile, ${N}.0), floor(tile / ${N}.0))) / ${N}.0;`;
const PART_VERT = /* glsl */`
attribute vec4 iPos; attribute vec4 iCol; attribute vec4 iMisc; // rotation, case, lueur, étirement
varying vec2 vUv; varying vec4 vCol; varying float vAdd;
${FOG_V}
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(iPos.xyz, 1.0);
  float c = cos(iMisc.x), s = sin(iMisc.x); vec2 p = position.xy * vec2(1.0, iMisc.w);
  mvPosition.xy += vec2(c * p.x - s * p.y, s * p.x + c * p.y) * iPos.w;
  gl_Position = projectionMatrix * mvPosition;
  float tile = iMisc.y; ${TILE_UV}
  vCol = iCol; vAdd = iMisc.z;
  #include <fog_vertex>
}`;
const QUAD_VERT = /* glsl */`
attribute vec4 iPos; attribute vec4 iCol; attribute vec4 iMisc; attribute vec3 iNor; // iMisc : rotation, case, lueur, avance
varying vec2 vUv; varying vec4 vCol; varying float vAdd;
${FOG_V}
void main() {
  vec3 n = iNor, a = abs(n.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 u = normalize(cross(a, n)), w = cross(n, u);
  float c = cos(iMisc.x), s = sin(iMisc.x);
  vec3 q = iPos.xyz + (u * (c * position.x - s * position.y) + w * (s * position.x + c * position.y)) * iPos.w + n * iMisc.w;
  vec4 mvPosition = modelViewMatrix * vec4(q, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  float tile = iMisc.y; ${TILE_UV}
  vCol = iCol; vAdd = iMisc.z;
  #include <fog_vertex>
}`;
const TRACE_VERT = /* glsl */`
attribute vec3 iA; attribute vec3 iB; attribute vec3 iTint; attribute vec2 iK; // âge 0..1, demi-largeur
varying vec2 vQ; varying vec3 vC; varying float vAge; varying float vLen;
void main() {
  float len = max(length(iB - iA), 0.01);
  // la tête file en un quart de la vie du trait, la queue la rattrape
  float head = clamp(iK.x * 3.2, 0.0, 1.0), tail = clamp(iK.x * 1.9 - 0.55, 0.0, 1.0);
  float k = mix(tail, head, uv.y);
  vec3 p = mix(iA, iB, k), d = (iB - iA) / len;
  vec3 side = normalize(cross(d, cameraPosition - p) + vec3(1e-5));
  // demi-largeur au moins égale à 1,6 pixel environ, quelle que soit la distance
  float w = max(iK.y, length(cameraPosition - p) * 0.0016);
  p += side * position.x * 2.0 * w;
  vQ = vec2(position.x * 2.0, k); vC = iTint; vAge = iK.x; vLen = len;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const TRACE_FRAG = /* glsl */`
varying vec2 vQ; varying vec3 vC; varying float vAge; varying float vLen;
void main() {
  // (borné : l'anticrénelage extrapole au-delà du bord, et pow() d'un négatif donne un NaN que le halo étale en carré noir)
  float x = min(1.0, abs(vQ.x)), core = 1.0 - smoothstep(0.12, 0.42, x), halo = pow(1.0 - x, 2.2) * 0.5;
  // ondulation du son le long du trait
  float w = 0.72 + 0.28 * sin(vQ.y * vLen * 9.0 - vAge * 40.0);
  float f = clamp(1.0 - vAge, 0.0, 1.0) * smoothstep(0.0, 0.05, vQ.y);
  vec3 c = (vC * (halo * w + core * 0.8) + vec3(0.8) * core) * f;
  gl_FragColor = vec4(c, 0.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createArmsFx(g) {
  const { ctx } = g, { THREE, scene } = ctx;
  const low = ctx.quality === 'low';
  const STAT = 72, PMAX = low ? 250 : 530, SPLATS = low ? 40 : 80, RINGS = low ? 36 : 64, QMAX = SPLATS + RINGS, TMAX = 24, NMAX = 14, NOTES = 10;
  const tex = makeAtlas(THREE), uAmb = { value: 1 };
  const _c = new THREE.Color(), _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _sc = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), FWD = new THREE.Vector3(0, 0, -1), _d = new THREE.Vector3();
  const colors = new Map(); // couleur → [r, v, b] linéaire (une entrée par couleur utilisée)
  const lin = (c) => { let a = colors.get(c); if (!a) { _c.set(c); colors.set(c, (a = [_c.r, _c.g, _c.b])); } return a; };
  const rnd = Math.random;
  const root = new THREE.Group(); root.name = 'missions-armees:effets'; scene.add(root);

  /** Panneaux instanciés : tampons préalloués, un appel de dessin. */
  function quads(max, vert, name, order, normals) {
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 2)); geo.setIndex([0, 1, 2, 0, 2, 3]);
    const at = (n) => new THREE.InstancedBufferAttribute(new Float32Array(max * n), n).setUsage(THREE.DynamicDrawUsage);
    const A = { pos: at(4), col: at(4), misc: at(4), nor: normals ? at(3) : null };
    geo.setAttribute('iPos', A.pos); geo.setAttribute('iCol', A.col); geo.setAttribute('iMisc', A.misc); if (normals) geo.setAttribute('iNor', A.nor);
    geo.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uTex: { value: tex }, uAmb }, vertexShader: vert, fragmentShader: FRAG, transparent: true, depthWrite: false, fog: true,
      side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
      polygonOffset: !!normals, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    });
    const mesh = new THREE.Mesh(geo, mat); mesh.name = name; mesh.frustumCulled = false; mesh.renderOrder = order; mesh.visible = false; root.add(mesh);
    const list = [A.pos, A.col, A.misc]; if (normals) list.push(A.nor);
    return { A, geo, mesh, mat, flush(n) { mesh.visible = n > 0; geo.instanceCount = n; if (n) for (let i = 0; i < list.length; i++) { const a = list[i]; a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; } } };
  }
  // ---- particules
  const PQ = quads(PMAX, PART_VERT, 'armes:particules', 12, false), F = (n) => new Float32Array(n);
  const P = { x: F(PMAX), y: F(PMAX), z: F(PMAX), vx: F(PMAX), vy: F(PMAX), vz: F(PMAX), age: F(PMAX), life: F(PMAX), s0: F(PMAX), s1: F(PMAX), a: F(PMAX), r: F(PMAX), g: F(PMAX), b: F(PMAX), tile: F(PMAX), rot: F(PMAX), rv: F(PMAX), gr: F(PMAX), drag: F(PMAX), add: F(PMAX) };
  const ARR = Object.values(P);
  let n = 0, stat = 0;
  function emit(x, y, z, vx, vy, vz, life, s0, s1, a, col, k, tile, gr, drag, add, rot, rv) {
    if (n >= PMAX - STAT) return; // (places gardées aux boules, aux bulles et aux notes de l'image)
    const i = n++;
    P.x[i] = x; P.y[i] = y; P.z[i] = z; P.vx[i] = vx; P.vy[i] = vy; P.vz[i] = vz; P.age[i] = 0; P.life[i] = life; P.s0[i] = s0; P.s1[i] = s1; P.a[i] = a;
    P.r[i] = col[0] * k; P.g[i] = col[1] * k; P.b[i] = col[2] * k; P.tile[i] = tile; P.gr[i] = gr; P.drag[i] = drag; P.add[i] = add; P.rot[i] = rot; P.rv[i] = rv;
  }
  /** Panneau pour cette image seulement. */
  const S = F(STAT * 12);
  function put(x, y, z, size, col, k, a, tile, add, rot, stretch) {
    if (stat >= STAT) return;
    const o = stat++ * 12; S[o] = x; S[o + 1] = y; S[o + 2] = z; S[o + 3] = size; S[o + 4] = col[0] * k; S[o + 5] = col[1] * k; S[o + 6] = col[2] * k; S[o + 7] = a; S[o + 8] = rot; S[o + 9] = tile; S[o + 10] = add; S[o + 11] = stretch;
  }
  // ---- disques orientés : [0, SPLATS) taches (réserve tournante), [SPLATS, QMAX) ondes
  const QQ = quads(QMAX, QUAD_VERT, 'armes:disques', 4, true);
  const Q = { x: F(QMAX), y: F(QMAX), z: F(QMAX), nx: F(QMAX), ny: F(QMAX), nz: F(QMAX), age: F(QMAX), life: F(QMAX), s0: F(QMAX), s1: F(QMAX), a: F(QMAX), r: F(QMAX), g: F(QMAX), b: F(QMAX), tile: F(QMAX), rot: F(QMAX), add: F(QMAX), push: F(QMAX) };
  let splatI = 0, ringI = 0, alive = 0;
  function disc(i, x, y, z, nx, ny, nz, life, s0, s1, a, col, k, tile, add, push, delay) {
    Q.x[i] = x; Q.y[i] = y; Q.z[i] = z; Q.nx[i] = nx; Q.ny[i] = ny; Q.nz[i] = nz; Q.age[i] = -(delay || 0); Q.life[i] = life; Q.s0[i] = s0; Q.s1[i] = s1; Q.a[i] = a;
    Q.r[i] = col[0] * k; Q.g[i] = col[1] * k; Q.b[i] = col[2] * k; Q.tile[i] = tile; Q.rot[i] = rnd() * 6.283; Q.add[i] = add; Q.push[i] = push;
  }
  const wave = (x, y, z, nx, ny, nz, life, s0, s1, a, col, k, tile, push, delay) => { disc(SPLATS + ringI, x, y, z, nx, ny, nz, life, s0, s1, a, col, k, tile, 1, push, delay); ringI = (ringI + 1) % RINGS; };
  // ---- traits
  const tGeo = new THREE.InstancedBufferGeometry();
  tGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]), 3)); tGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2)); tGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const tAt = (k) => new THREE.InstancedBufferAttribute(new Float32Array(TMAX * k), k).setUsage(THREE.DynamicDrawUsage);
  const tA = tAt(3), tB = tAt(3), tC = tAt(3), tK = tAt(2), tAge = F(TMAX).fill(9), tLife = F(TMAX).fill(1);
  tGeo.setAttribute('iA', tA); tGeo.setAttribute('iB', tB); tGeo.setAttribute('iTint', tC); tGeo.setAttribute('iK', tK); tGeo.instanceCount = 0;
  const tMat = new THREE.ShaderMaterial({ vertexShader: TRACE_VERT, fragmentShader: TRACE_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation });
  const tMesh = new THREE.Mesh(tGeo, tMat); tMesh.name = 'armes:traits'; tMesh.frustumCulled = false; tMesh.renderOrder = 13; tMesh.visible = false; root.add(tMesh);
  let tI = 0;
  // ---- filets : un dôme de mailles, instancié
  const netTex = makeNetTexture(THREE, low);
  const nGeo = new THREE.SphereGeometry(1, low ? 14 : 22, low ? 5 : 8, 0, Math.PI * 2, 0, Math.PI * 0.56);
  { // le bas du dôme ondule et s'évase, comme une jupe posée au sol
    const p = nGeo.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i), a = Math.atan2(p.getZ(i), p.getX(i)), k = Math.max(0, 0.45 - y); const f = 1 + k * (0.22 + 0.16 * Math.sin(a * 6)); p.setX(i, p.getX(i) * f); p.setZ(i, p.getZ(i) * f); } nGeo.computeVertexNormals();
  }
  const nMat = new THREE.MeshStandardMaterial({ map: netTex, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.6, emissive: 0xffc861, emissiveMap: netTex, emissiveIntensity: 0.22 });
  const nMesh = new THREE.InstancedMesh(nGeo, nMat, NMAX); nMesh.name = 'armes:filets'; nMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); nMesh.frustumCulled = false; nMesh.castShadow = !low; nMesh.count = 0; nMesh.visible = false; root.add(nMesh);
  const nets = Array.from({ length: 8 }, () => ({ on: false, obj: null, x: 0, y: 0, z: 0, r: 1, age: 0, life: 1, yaw: 0, h: 1, from: false, fx: 0, fy: 0, fz: 0, fr: 0, fq: new THREE.Quaternion() }));
  const flyM = F(6 * 16); let flyN = 0; const nf = { on: false, x: 0, y: 0, z: 0, r: 0, q: new THREE.Quaternion() }; // toile en vol qui vient de toucher
  // ---- bruits rendus
  const notes = Array.from({ length: NOTES }, () => ({ on: false, x: 0, y: 0, z: 0, x0: 0, y0: 0, z0: 0, tx: 0, ty: 0, tz: 0, t: 0, dur: 1, seed: 0, tail: 0, col: null }));
  const NOTE_COL = ['#7df9ff', '#ffd166', '#ff8fc7', '#9dff9d'];

  const reduced = (() => { try { return matchMedia('(prefers-reduced-motion: reduce)'); } catch { return null; } })();
  const fxScale = () => { const f = ctx.ui?.prefs?.fx; return f === 'off' || reduced?.matches ? 0 : f === 'soft' ? 0.5 : 1; };
  const WHITE = [1, 1, 1], STONE = lin('#cfc6b4'), WOOD = lin('#c08a4e'), DUST = lin('#b9ab90'), WATER = lin('#cfeeff'), SPARK = lin('#ffd98a'), GOLD = lin('#ffd23f'), CYAN = lin('#7df9ff'), SLEEP = lin('#bcd9ff'), LIME = lin('#c8ff3a');
  const PARTY = ['#ff7f6b', '#ffb03a', '#ffe14d', '#8dff7a', '#5fd8ff', '#b48cff', '#ff8ad0'];
  /** Repère de la cible : un trait face à la caméra, posé sur le cercle d'angle a. */
  function dirTick(x, y, z, a, r, size, k) { const e = ctx.camera.matrixWorld.elements, c = Math.cos(a) * r, s = Math.sin(a) * r; put(x + e[0] * c + e[4] * s, y + e[1] * c + e[5] * s, z + e[2] * c + e[6] * s, size * 0.17, LIME, 1.3, 0.35 + 0.65 * k, T.streak, 0.6, a - Math.PI / 2, 2.2); }
  let t = 0;

  /** Gerbe dans l'hémisphère de la normale. */
  function spray(x, y, z, nx, ny, nz, cnt, sp, life, s0, s1, a, col, k, tile, gr, add, drag = 1.5) {
    for (let i = 0; i < cnt; i++) {
      let vx = rnd() * 2 - 1, vy = rnd() * 2 - 1, vz = rnd() * 2 - 1; const d = vx * nx + vy * ny + vz * nz;
      if (d < 0) { vx -= 2 * d * nx; vy -= 2 * d * ny; vz -= 2 * d * nz; }
      const v = sp * (0.35 + 0.65 * rnd());
      emit(x, y, z, (vx + nx * 0.7) * v, (vy + ny * 0.7) * v, (vz + nz * 0.7) * v, life * (0.6 + 0.4 * rnd()), s0 * (0.7 + 0.6 * rnd()), s1, a, col, k, tile, gr, drag, add, rnd() * 6.28, (rnd() - 0.5) * 12);
    }
  }
  const fx = {
    root, stats: { particles: 0, discs: 0, nets: 0 },
    tracer(x0, y0, z0, x1, y1, z1, color = TOOLS.pichenette.color) {
      const c = lin(color), i = tI, len = Math.hypot(x1 - x0, y1 - y0, z1 - z0); tI = (tI + 1) % TMAX;
      tA.setXYZ(i, x0, y0, z0); tB.setXYZ(i, x1, y1, z1); const k = low ? 1.5 : 2.4; tC.setXYZ(i, c[0] * k, c[1] * k, c[2] * k);
      tAge[i] = 0; tLife[i] = 0.13 + Math.min(0.09, len * 0.002); tK.setXY(i, 0, 0.026 * (low ? 1.6 : 1));
      if (len < 0.4) return;
      // anneaux de son semés le long du trait, qui s'ouvrent l'un après l'autre
      const ux = (x1 - x0) / len, uy = (y1 - y0) / len, uz = (z1 - z0) / len, m = Math.min(low ? 3 : 5, 1 + Math.floor(len / 3));
      for (let j = 0; j < m; j++) { const d = 0.7 + (j + 0.35) * Math.min(4.2, (len - 0.7) / m); if (d > len - 0.3) break; wave(x0 + ux * d, y0 + uy * d, z0 + uz * d, ux, uy, uz, 0.26, 0.07, 0.42 + 0.1 * j, 0.6, c, 1.5, T.ring, 0, d * 0.008); }
    },
    muzzle(obj, color = TOOLS.pichenette.color, size = 1) { // size : 1 Pichenette, moins pour un outil rapide
      const k = fxScale(); if (!k || !obj) return;
      obj.getWorldPosition(_v); obj.getWorldQuaternion(_q); _d.copy(FWD).applyQuaternion(_q);
      const c = lin(color);
      emit(_v.x + _d.x * 0.06, _v.y + _d.y * 0.06, _v.z + _d.z * 0.06, _d.x * 1.5, _d.y * 1.5, _d.z * 1.5, 0.065, 0.16 * size, 0.33 * size, 0.85 * k, c, 2.6, T.flash, 0, 0, 1, rnd() * 6.28, 0);
      emit(_v.x, _v.y, _v.z, 0, 0, 0, 0.09, 0.26 * size, 0.38 * size, 0.42 * k, c, 1.4, T.dot, 0, 0, 1, 0, 0);
      wave(_v.x, _v.y, _v.z, _d.x, _d.y, _d.z, 0.18, 0.08 * size, 0.46 * size, 0.7 * k, c, 1.9, T.ring, 0.25, 0);
    },
    impact(x, y, z, nx = 0, ny = 1, nz = 0, mat = 'pierre') {
      const m = low ? 0.55 : 1, ox = x + nx * 0.04, oy = y + ny * 0.04, oz = z + nz * 0.04;
      if (mat === 'eau') {
        spray(x, y, z, 0, 1, 0, Math.round(9 * m), 2.6, 0.6, 0.07, 0.03, 0.9, WATER, 1.1, T.ball, G, 0); wave(x, y + 0.03, z, 0, 1, 0, 0.8, 0.15, 1.5, 0.5, WATER, 0.9, T.wave, 0, 0); return;
      }
      if (mat === 'foe') {
        wave(ox, oy, oz, nx, ny, nz, 0.24, 0.12, 0.95, 0.9, CYAN, 2, T.wave, 0.12, 0);
        spray(ox, oy, oz, nx, ny, nz, Math.round(6 * m), 3.2, 0.42, 0.13, 0.05, 1, GOLD, 1.25, T.star, 5, 0.15);
        emit(ox, oy, oz, 0, 0, 0, 0.1, 0.5, 0.75, 0.75 * fxScale(), WHITE, 1.9, T.flash, 0, 0, 1, rnd() * 6, 0); return;
      }
      wave(ox, oy, oz, nx, ny, nz, 0.22, 0.08, 0.55, 0.55, CYAN, 1.3, T.wave, 0.03, 0);
      const col = mat === 'bois' ? WOOD : mat === 'sol' ? DUST : STONE;
      if (mat === 'metal') spray(ox, oy, oz, nx, ny, nz, Math.round(8 * m), 4.6, 0.3, 0.05, 0.02, 1, SPARK, 3, T.dot, G * 0.7, 1);
      else {
        spray(ox, oy, oz, nx, ny, nz, Math.round(6 * m), 2.8, 0.55, 0.055, 0.03, 1, col, 0.8, T.chip, G, 0);
        spray(ox, oy, oz, nx, ny, nz, Math.round(3 * m), 0.7, 0.75, 0.14, 0.5, 0.42, col, 1, T.puff, -0.4, 0);
      }
    },
    splat(x, y, z, nx = 0, ny = 1, nz = 0, color = TOOLS.barbouilleur.color) {
      const c = lin(color), s = 0.42 + rnd() * 0.4;
      disc(splatI, x + nx * 0.012, y + ny * 0.012, z + nz * 0.012, nx, ny, nz, 45, s * 0.35, s, 0.97, c, 0.95, T.sp1 + Math.floor(rnd() * 3), 0, 0, 0); splatI = (splatI + 1) % SPLATS;
      spray(x + nx * 0.05, y + ny * 0.05, z + nz * 0.05, nx, ny, nz, low ? 3 : 6, 2.4, 0.45, 0.075, 0.03, 1, c, 1, T.ball, G, 0);
    },
    /** Peinture reçue par un adversaire : une éclaboussure brève (rien ne reste en l'air quand il bouge) et une tache au sol, derrière lui. */
    smear(x, y, z, nx, ny, nz, color, gx, gy, gz) {
      const c = lin(color); emit(x + nx * 0.06, y, z + nz * 0.06, 0, 0, 0, 0.2, 0.3, 0.62, 0.95, c, 1, T.sp1 + Math.floor(rnd() * 3), 0, 0, 1, rnd() * 6.28, 0);
      this.splat(gx, gy, gz, 0, 1, 0, color); spray(x + nx * 0.05, y, z + nz * 0.05, nx, ny + 0.4, nz, low ? 3 : 7, 2.2, 0.45, 0.075, 0.03, 1, c, 1, T.ball, G, 0);
    },
    stars(x, y, z) { for (let i = 0; i < 5; i++) { const a = (i / 5) * 6.283; emit(x + Math.cos(a) * 0.12, y, z + Math.sin(a) * 0.12, Math.cos(a) * 1.5, 1.1 + rnd() * 0.6, Math.sin(a) * 1.5, 0.75, 0.15, 0.2, 1, GOLD, 1.2, T.star, 2.4, 1.6, 0.15, rnd() * 6, 5); } emit(x, y + 0.1, z, 0, 0.35, 0, 0.7, 0.3, 0.42, 0.9, GOLD, 1.1, T.swirl, 0, 0, 0.3, 0, 7); },
    zzz(x, y, z) { for (let i = 0; i < 3; i++) emit(x + 0.05 * i, y + 0.12 * i, z, 0.1 + 0.05 * i, 0.3 + 0.05 * i, 0.04, 1.5 + 0.25 * i, 0.1 + 0.03 * i, 0.2 + 0.05 * i, 0.95, SLEEP, 1.05, T.zed, -0.05, 0.4, 0.1, -0.2 + 0.2 * i, 0.35 - 0.3 * i); },
    puff(x, y, z, k = 6) { spray(x, y, z, 0, 1, 0, low ? Math.ceil(k / 2) : k, 1, 0.8, 0.25, 0.8, 0.5, DUST, 1.1, T.puff, -0.3, 0); },
    note(x, y, z, tx, ty, tz) {
      let b = notes[0]; for (const o of notes) { if (!o.on) { b = o; break; } if (o.t / o.dur > b.t / b.dur) b = o; }
      b.on = true; b.x = b.x0 = x; b.y = b.y0 = y; b.z = b.z0 = z; b.tx = Number.isFinite(tx) ? tx : x; b.ty = Number.isFinite(ty) ? ty : y + 30; b.tz = Number.isFinite(tz) ? tz : z; b.t = 0; b.tail = 0; b.seed = rnd() * 6.28;
      b.dur = Math.min(3.2, 1.4 + Math.hypot(b.tx - x, b.ty - y, b.tz - z) / 30); b.col = lin(NOTE_COL[Math.floor(rnd() * NOTE_COL.length)]);
      wave(x, y, z, 0, 1, 0, 0.6, 0.2, 2.2, 0.8, b.col, 1.6, T.wave, 0.1, 0); emit(x, y, z, 0, 0, 0, 0.35, 0.4, 1.1, 0.6 * (fxScale() || 0.3), b.col, 1.5, T.dot, 0, 0, 1, 0, 0);
    },
    net(obj, x, y, z, r = 1, life = 6, tall = 0) { let b = nets[0]; for (const o of nets) { if (!o.on) { b = o; break; } if (o.life - o.age < b.life - b.age) b = o; } b.on = true; b.obj = obj || null; b.x = x; b.y = y; b.z = z; b.r = r; b.life = life; b.h = tall > 0 ? tall : r * 1.35; b.age = 0; b.yaw = rnd() * 6.28; b.from = nf.on; if (nf.on) { b.fx = nf.x; b.fy = nf.y; b.fz = nf.z; b.fr = nf.r; b.fq.copy(nf.q); nf.on = false; } fx.puff(x, y + 0.1, z, 5); return b; },
    /** Le prochain filet posé part de la toile en vol (sa dernière pose dessinée) et se referme sur sa prise. */
    netFrom(x, y, z) { nf.on = nf.r > 0 && Number.isFinite(x); // (sans position : annulé)
      nf.x = x; nf.y = y; nf.z = z; },
    flyNet(x, y, z, dx, dy, dz, r, spin) {
      if (flyN >= 6) return;
      _d.set(dx, dy, dz).normalize(); _q.setFromUnitVectors(UP, _d); _m.makeRotationY(spin); const qs = _q; _sc.set(r, r * 0.75, r);
      _q2.setFromRotationMatrix(_m); qs.multiply(_q2); _m.compose(_v.set(x, y, z), qs, _sc); _m.toArray(flyM, flyN++ * 16); nf.r = r; nf.q.copy(qs);
    },
    ball(x, y, z, r, color) { put(x, y, z, r * 2.8, lin(color), 1, 1, T.ball, 0, 0, 1); },
    glyph(x, y, z, size, color, a = 1, bubble = false) {
      const c = lin(color);
      put(x, y, z, size * 1.5, c, 0.7, 0.34 * a, T.dot, 1, 0, 1);
      if (bubble) { put(x, y, z, size * 1.12, c, 1.25, 0.95 * a, T.wave, 0.35, 0, 1); put(x - size * 0.02, y + size * 0.27, z, size * 0.26, WHITE, 1.4, 0.75 * a, T.dot, 1, 0, 0.6); }
      put(x, y, z, size * (bubble ? 0.56 : 0.8), c, 1.35, a, T.note, 0.12, Math.sin(t * 3 + x) * 0.16, 1);
    },
    mark(x, y, z, color) { // taille minimale à l'écran : à 30 m on sait encore où sont les voleurs
      const d = Math.hypot(ctx.camera.position.x - x, ctx.camera.position.y - y, ctx.camera.position.z - z), s = Math.max(0.36, d * 0.04), c = lin(color), yy = y + s * 0.5 + 0.05 * Math.sin(t * 4 + x);
      put(x, yy, z, s * 1.5, c, 0.8, 0.4, T.dot, 1, 0, 1); put(x, yy, z, s, c, 1.4, 1, T.note, 0.1, Math.sin(t * 5 + z) * 0.12, 1);
    },
    pop(x, y, z, color, soft) {
      const c = lin(color); emit(x, y, z, 0, 0, 0, soft ? 0.7 : 0.32, soft ? 0.7 : 1.1, soft ? 2.2 : 2.6, soft ? 0.4 : 0.9, c, 1.5, T.wave, 0, 0, 0.8, 0, 0);
      if (soft) return;
      emit(x, y, z, 0, 0, 0, 0.12, 0.9, 1.6, 0.7 * fxScale(), WHITE, 1.7, T.flash, 0, 0, 1, rnd() * 6, 0);
      spray(x, y, z, 0, 1, 0, low ? 6 : 12, 4.2, 0.6, 0.16, 0.05, 1, c, 1.5, T.star, 6, 0.3);
    },
    target(x, y, z, size, k = 1) {
      const u = (t * 1.5) % 1, b = 1 + 0.07 * Math.sin(t * 14);
      put(x, y, z, size * 1.25 * b, LIME, 1.15, 0.9, T.ring, 0.75, 0, 1); // l'anneau fixe
      put(x, y, z, size * (3.1 - 1.8 * u), LIME, 1.1, 0.9 * u, T.ring, 0.75, 0, 1); // l'anneau qui se resserre
      for (let i = 0; i < 4; i++) { const a = t * 1.8 + (i * Math.PI) / 2, r = size * 0.78 * b; dirTick(x, y, z, a, r, size, k); }
    },
    steam(x, y, z, vx, vz) { for (let i = 0; i < 2; i++) emit(x, y, z, vx * (0.8 + 0.5 * rnd()), 0.6 + rnd() * 0.8, vz * (0.8 + 0.5 * rnd()), 0.8 + rnd() * 0.3, 0.22, 1.05, 0.62, WHITE, 1, T.puff, -1.6, 1.3, 0, rnd() * 6, 1.5); },
    fountain(x, y, z) {
      const c = lin(PARTY[Math.floor(rnd() * PARTY.length)]), a = rnd() * 6.283, v = 1.2 + rnd() * 3.2;
      emit(x, y, z, Math.cos(a) * v, 8 + rnd() * 4.5, Math.sin(a) * v, 1.9, 0.75 + rnd() * 0.35, 0.5, 1, c, 1.4, T.note, 7, 0.15, 0.15, (rnd() - 0.5) * 0.8, (rnd() - 0.5) * 3);
      emit(x, y, z, Math.cos(a) * v * 1.4, 6 + rnd() * 4, Math.sin(a) * v * 1.4, 1.1, 0.2, 0.05, 1, c, 2, T.star, 7, 0.3, 0.7, rnd() * 6, 6);
    },
    bouquet(x, y, z, color) {
      const c = lin(color), m = low ? 16 : 42; emit(x, y, z, 0, 0, 0, 0.22, 3.5, 6, 0.8 * (fxScale() || 0.3), c, 1.8, T.flash, 0, 0, 1, rnd() * 6, 0); emit(x, y, z, 0, 0, 0, 0.8, 2, 9, 0.6, c, 1.4, T.wave, 0, 0, 0.9, 0, 0);
      for (let i = 0; i < m; i++) { const u = 2 * rnd() - 1, a = rnd() * 6.283, r = Math.sqrt(1 - u * u), v = 7.5 * (0.75 + 0.25 * rnd()); emit(x, y, z, Math.cos(a) * r * v, u * v + 1, Math.sin(a) * r * v, 1.25 + rnd() * 0.4, 0.95, 0.2, 1, i % 3 ? c : WHITE, 1.7, i % 5 ? T.star : T.note, 2.6, 1.5, 0.55, rnd() * 6, 5); }
    },
    sparkle(x, y, z, color, dt) { if (rnd() < dt * 26) emit(x + (rnd() - 0.5) * 0.4, y + (rnd() - 0.5) * 0.4, z + (rnd() - 0.5) * 0.4, (rnd() - 0.5) * 0.5, -0.5, (rnd() - 0.5) * 0.5, 0.9, 0.2, 0.03, 0.95, lin(color), 1.7, rnd() < 0.35 ? T.star : T.dot, 0.5, 1, 0.8, rnd() * 6, 2); },
    ring(x, y, z, r, color = '#ffd166', sec = 0.7) { wave(x, y + 0.06, z, 0, 1, 0, sec, 0.4, r * 2, 0.9, lin(color), 1.6, T.wave, 0, 0); },
    update(dt) {
      t += dt;
      if (ctx.env?.isNight) { const h = +ctx.store?.timeOfDay, k = Number.isFinite(h) ? Math.max(0, Math.min(1, (h - 5.5) / 2, (21 - h) / 2)) : ctx.env.isNight() ? 0 : 1; uAmb.value = 0.16 + 0.84 * k; }
      // notes : montée en spirale puis envol
      for (const b of notes) {
        if (!b.on) continue;
        b.t += dt; const k = b.t / b.dur; if (k >= 1) { b.on = false; continue; }
        const e = k * k * (3 - 2 * k), up = Math.min(1, k * 2.2), w = 0.45 * (1 - k), a = b.seed + b.t * 5;
        b.x = b.x0 + (b.tx - b.x0) * e * e + Math.cos(a) * w * up; b.z = b.z0 + (b.tz - b.z0) * e * e + Math.sin(a) * w * up; b.y = b.y0 + (b.ty - b.y0) * e * 0.7 + (b.ty - b.y0) * e * e * 0.3 + up * 0.5;
        const fade = Math.min(1, (1 - k) * 4, k * 8);
        put(b.x, b.y, b.z, 0.95, b.col, 0.9, 0.5 * fade, T.dot, 1, 0, 1); put(b.x, b.y, b.z, 0.5, b.col, 1.35, fade, T.note, 0.15, Math.sin(b.t * 6) * 0.3, 1);
        if ((b.tail += dt) > 0.045) { b.tail = 0; emit(b.x, b.y, b.z, (rnd() - 0.5) * 0.4, -0.3, (rnd() - 0.5) * 0.4, 0.6, 0.12, 0.02, 0.8, b.col, 1.8, T.dot, 0.6, 1, 1, 0, 0); }
      }
      // particules
      const pa = PQ.A.pos.array, ca = PQ.A.col.array, ma = PQ.A.misc.array;
      for (let i = 0; i < n; i++) {
        const age = P.age[i] + dt;
        if (age >= P.life[i]) { const j = --n; if (i !== j) for (let q = 0; q < ARR.length; q++) ARR[q][i] = ARR[q][j]; i--; continue; }
        P.age[i] = age; const d = Math.max(0, 1 - P.drag[i] * dt);
        P.vx[i] *= d; P.vz[i] *= d; P.vy[i] = P.vy[i] * (P.gr[i] < G * 0.6 ? d : 1) - P.gr[i] * dt;
        P.x[i] += P.vx[i] * dt; P.y[i] += P.vy[i] * dt; P.z[i] += P.vz[i] * dt; P.rot[i] += P.rv[i] * dt;
        const k = age / P.life[i], o = i * 4, tl = P.tile[i];
        // (étoiles, Z : elles « sautent » à leur taille, puis tiennent)
        const pop = tl === T.star || tl === T.zed || tl === T.swirl ? Math.min(1, k * 7) : 1;
        pa[o] = P.x[i]; pa[o + 1] = P.y[i]; pa[o + 2] = P.z[i]; pa[o + 3] = (P.s0[i] + (P.s1[i] - P.s0[i]) * k) * pop;
        ca[o] = P.r[i]; ca[o + 1] = P.g[i]; ca[o + 2] = P.b[i]; ca[o + 3] = P.a[i] * Math.min(1, (1 - k) * (tl === T.puff ? 1.3 : 3));
        ma[o] = P.rot[i]; ma[o + 1] = tl; ma[o + 2] = P.add[i]; ma[o + 3] = 1;
      }
      const total = Math.min(PMAX, n + stat);
      for (let i = n; i < total; i++) { const o = i * 4, s = (i - n) * 12; for (let q = 0; q < 4; q++) { pa[o + q] = S[s + q]; ca[o + q] = S[s + 4 + q]; ma[o + q] = S[s + 8 + q]; } }
      stat = 0; PQ.flush(total);
      // disques
      const qp = QQ.A.pos.array, qc = QQ.A.col.array, qm = QQ.A.misc.array, qn = QQ.A.nor.array; let c = 0;
      for (let i = 0; i < QMAX; i++) {
        if (Q.life[i] <= 0) continue;
        const age = (Q.age[i] += dt); if (age >= Q.life[i]) { Q.life[i] = 0; continue; } if (age < 0) continue;
        const k = age / Q.life[i], o = c * 4, o3 = c * 3, isS = i < SPLATS, e = isS ? Math.min(1, age / 0.09) : 1 - (1 - k) * (1 - k); c++;
        qp[o] = Q.x[i]; qp[o + 1] = Q.y[i]; qp[o + 2] = Q.z[i]; qp[o + 3] = Q.s0[i] + (Q.s1[i] - Q.s0[i]) * e;
        qc[o] = Q.r[i]; qc[o + 1] = Q.g[i]; qc[o + 2] = Q.b[i]; qc[o + 3] = Q.a[i] * (isS ? Math.min(1, (1 - k) * 8) : (1 - k) * (1 - k * 0.3));
        qm[o] = Q.rot[i]; qm[o + 1] = Q.tile[i]; qm[o + 2] = Q.add[i]; qm[o + 3] = Q.push[i] * e; qn[o3] = Q.nx[i]; qn[o3 + 1] = Q.ny[i]; qn[o3 + 2] = Q.nz[i];
      }
      alive = c; QQ.flush(c);
      // traits
      let live = false;
      for (let i = 0; i < TMAX; i++) { if (tAge[i] < tLife[i]) { tAge[i] += dt; live = true; } tK.setX(i, Math.min(1, tAge[i] / tLife[i])); }
      tMesh.visible = live; tGeo.instanceCount = live ? TMAX : 0; if (live) { tA.needsUpdate = tB.needsUpdate = tC.needsUpdate = tK.needsUpdate = true; }
      // filets : posés (ils gigotent, puis s'effilochent), et en vol
      let m = 0;
      for (const b of nets) {
        if (!b.on) continue;
        b.age += dt; const left = b.life - b.age; if (left <= 0) { b.on = false; b.obj = null; fx.puff(b.x, b.y + 0.4, b.z, 4); continue; }
        if (b.obj) { const e = b.obj.matrixWorld?.elements; if (e) { b.x = e[12]; b.y = e[13]; b.z = e[14]; } }
        const inn = Math.min(1, b.age / 0.16), pop = inn < 1 ? 0.5 + 0.62 * inn : 1 + 0.12 * Math.exp(-(b.age - 0.16) * 9), wob = Math.sin(b.age * 13) * (left < 1.2 ? 0.075 : 0.03), out = Math.min(1, left / 0.25);
        _m.compose(_v.set(b.x, b.y, b.z), _q.setFromAxisAngle(UP, b.yaw + wob), _sc.set(b.r * pop * out * (1 + wob), b.h * out * (1 - wob) * (2 - pop), b.r * pop * out * (1 - wob)));
        if (b.from && inn < 1) { const e = inn * inn * (3 - 2 * inn); _v.set(b.fx + (b.x - b.fx) * e, b.fy + (b.y - b.fy) * e, b.fz + (b.z - b.fz) * e); _q.slerp(b.fq, 1 - e); const w = b.fr + (b.r * 1.12 - b.fr) * e; _sc.set(w, b.fr * 0.75 + (b.h * 0.88 - b.fr * 0.75) * e, w); _m.compose(_v, _q, _sc); }
        nMesh.setMatrixAt(m++, _m);
      }
      for (let i = 0; i < flyN && m < NMAX; i++) { _m.fromArray(flyM, i * 16); nMesh.setMatrixAt(m++, _m); }
      flyN = 0; nMesh.count = m; nMesh.visible = m > 0; if (m) nMesh.instanceMatrix.needsUpdate = true;
      fx.stats.particles = n; fx.stats.discs = alive; fx.stats.nets = m;
    },
    /** Reste-t-il quelque chose à animer ? */
    get busy() { return n > 0 || alive > 0 || nMesh.count > 0 || tMesh.visible || notes.some((b) => b.on); },
    clear() { n = stat = flyN = 0; Q.life.fill(0); tAge.fill(9); for (const b of nets) { b.on = false; b.obj = null; } for (const b of notes) b.on = false; fx.update(0); },
    dispose() { root.removeFromParent(); for (const k of [PQ, QQ]) { k.geo.dispose(); k.mat.dispose(); } tGeo.dispose(); tMat.dispose(); nGeo.dispose(); nMat.dispose(); nMesh.dispose(); tex.dispose(); netTex.dispose(); },
  };
  const _q2 = new THREE.Quaternion();
  return fx;
}
