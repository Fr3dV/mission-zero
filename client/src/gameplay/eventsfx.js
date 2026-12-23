// Événements de la ville — mise en scène (lot A) : flammes, fumée, jets d'eau, notes de musique, lueurs, chat,
// triangle de signalisation, guitare. Aucun lien avec le gameplay : events.js décide, ce module dessine.
//
// Contrat : createEventsFx(ctx) -> {
//   fire(w, k, dt, camD, acc, main)      feu à la fenêtre w (nappe de flammes, langues, braises, fumée ; k = intensité 0..1 ;
//                                        main false : fenêtre voisine, sans colonne de fumée ni lueur propres)
//   scorch(w, soot, k)                   mur autour de la fenêtre w pour CETTE image : suie (0..1) et baie embrasée (k) ou noircie
//   hiss(w, dt, k, acc)                  vapeur blanche : l'eau touche le feu
//   steam(x, y, z, dt, k, acc)           fumée blanche résiduelle (feu éteint)
//   (w : { x, y, z centre de la baie au nu du mur, nx, nz normale vers la rue, hw, hh demi-largeur et demi-hauteur de la baie,
//    lft, rgt, up place libre du mur à gauche, à droite et au-dessus (m, depuis le centre), seed })
//   hood(x, y, z, dt, acc)               petite fumée de capot (accident)
//   (acc : objet de l'appelant qui garde les restes d'émission d'une image à l'autre — aucune allocation)
//   note(x, y, z)                        une note de musique qui s'envole (concert)
//   glow(x, y, z, size, r, g, b, a)      lueur additive pour CETTE image (à rappeler chaque image)
//   spray(key, from|null, to)            jet d'eau entre deux points (from null : coupe le jet) ; expire sans rappel en 60 s
//   cutNear(x, y, z, r)                  coupe les jets qui visent à moins de r m de ce point
//   makeCat(), makeTriangle(), makeGuitar()   objets 3D (géométries et matériaux partagés)
//   update(dt)                           simule et téléverse les particules ; stats ; dispose()
// }
// Particules : trois tampons d'instances (fumée, eau, notes ; flammes ; lueurs additives), quads
// orientés vers la caméra dans le vertex shader, atlas canvas 2 × 2 dessiné une fois. Tableaux typés préalloués,
// rien n'est alloué par image ; aucune lumière dynamique (les flammes dépassent 1 : le bloom fait la lueur).
// Feu : deux tampons de plus (createQuads), un quad par fenêtre — « murs » (suie et baie embrasée, posé sur la façade) et
// « nappes » (rideau de flammes procédural, tourné vers la caméra autour de la verticale) ; un appel de rendu chacun.

const TILE_PUFF = 0, TILE_FLAME = 1, TILE_DROP = 2, TILE_NOTE = 3;
const JET_TTL = 60;            // s : un jet non rappelé s'éteint seul
const G = 9.8;
const WIND_X = 0.55, WIND_Z = 0.3; // vent léger : la colonne de fumée penche (m/s)

const VERT = /* glsl */`
attribute vec4 iPos;   // x, y, z, taille
attribute vec4 iCol;   // r, v, b, opacité
attribute vec2 iMisc;  // rotation, case de l'atlas
varying vec2 vUv;
varying vec4 vCol;
#include <fog_pars_vertex>
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(iPos.xyz, 1.0);
  float c = cos(iMisc.x), s = sin(iMisc.x);
  mvPosition.xy += vec2(c * position.x - s * position.y, s * position.x + c * position.y) * iPos.w;
  gl_Position = projectionMatrix * mvPosition;
  float t = iMisc.y;
  vUv = (uv + vec2(mod(t, 2.0), floor(t / 2.0))) * 0.5;
  vCol = iCol;
  #include <fog_vertex>
}`;
const FRAG = /* glsl */`
uniform sampler2D uTex;
varying vec2 vUv;
varying vec4 vCol;
#include <fog_pars_fragment>
void main() {
  vec4 t = texture2D(uTex, vUv);
  float a = t.a * vCol.a;
  if (a < 0.004) discard;
  gl_FragColor = vec4(t.rgb * vCol.rgb, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

/** Atlas 2 × 2 : bouffée de fumée, flamme, goutte, note de musique (canvas, dessiné une seule fois). */
function makeAtlas(THREE) {
  const S = 128, cv = document.createElement('canvas');
  cv.width = cv.height = S * 2;
  const g = cv.getContext('2d');
  // fumée : disque doux bosselé (quelques boules superposées)
  let rnd = 7;
  const r = () => { rnd = (rnd * 16807) % 2147483647; return rnd / 2147483647; };
  for (let k = 0; k < 9; k++) {
    const a = r() * Math.PI * 2, d = r() * 22, x = S / 2 + Math.cos(a) * d, y = S / 2 + Math.sin(a) * d, rr = 26 + r() * 22;
    const gr = g.createRadialGradient(x, y, 0, x, y, rr);
    gr.addColorStop(0, 'rgba(255,255,255,0.42)'); gr.addColorStop(0.6, 'rgba(255,255,255,0.22)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
  }
  // flamme : goutte inversée, cœur blanc-jaune, bord orangé (multiplié ensuite par la couleur de la particule)
  g.save(); g.translate(S, 0);
  const fl = g.createRadialGradient(S / 2, S * 0.62, 2, S / 2, S * 0.55, S * 0.48);
  fl.addColorStop(0, 'rgba(255,255,235,1)'); fl.addColorStop(0.35, 'rgba(255,214,120,0.9)'); fl.addColorStop(0.75, 'rgba(255,120,40,0.35)'); fl.addColorStop(1, 'rgba(255,80,20,0)');
  g.fillStyle = fl;
  g.beginPath(); g.moveTo(S / 2, S * 0.04);
  g.bezierCurveTo(S * 0.78, S * 0.38, S * 0.94, S * 0.66, S * 0.8, S * 0.84);
  g.bezierCurveTo(S * 0.66, S * 0.98, S * 0.34, S * 0.98, S * 0.2, S * 0.84);
  g.bezierCurveTo(S * 0.06, S * 0.66, S * 0.22, S * 0.38, S / 2, S * 0.04);
  g.fill(); g.restore();
  // goutte : disque net au cœur clair
  g.save(); g.translate(0, S);
  const dr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S * 0.36);
  dr.addColorStop(0, 'rgba(255,255,255,1)'); dr.addColorStop(0.55, 'rgba(255,255,255,0.75)'); dr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = dr; g.fillRect(0, 0, S, S); g.restore();
  // note de musique (croche) sur fond transparent, contour sombre pour la lisibilité
  g.save(); g.translate(S, S);
  g.lineJoin = 'round'; g.lineCap = 'round';
  const noteP = () => {
    g.beginPath(); g.ellipse(S * 0.38, S * 0.74, S * 0.16, S * 0.115, -0.45, 0, Math.PI * 2);
    g.moveTo(S * 0.52, S * 0.7); g.lineTo(S * 0.52, S * 0.16); g.quadraticCurveTo(S * 0.66, S * 0.3, S * 0.8, S * 0.36); g.quadraticCurveTo(S * 0.72, S * 0.24, S * 0.56, S * 0.12);
  };
  noteP(); g.strokeStyle = 'rgba(20,20,30,0.9)'; g.lineWidth = 14; g.stroke();
  noteP(); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 7; g.stroke();
  g.restore();
  const tex = new THREE.CanvasTexture(cv);
  tex.flipY = false; // (les cases sont comptées depuis le haut du canvas : retournée, l'atlas donnait des notes de musique à la place des flammes)
  tex.colorSpace = THREE.SRGBColorSpace; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

/** Réserve de particules : simulation CPU (tableaux typés), un quad instancié par particule vivante. */
function createPool(THREE, scene, tex, max, additive, name, order) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const aPos = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const aCol = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const aMisc = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('iPos', aPos); geo.setAttribute('iCol', aCol); geo.setAttribute('iMisc', aMisc);
  geo.instanceCount = 0;
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTex: { value: null } }]),
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, fog: true,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  mat.uniforms.uTex.value = tex;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name; mesh.frustumCulled = false; mesh.renderOrder = order;
  mesh.castShadow = false; mesh.receiveShadow = false;
  scene.add(mesh);
  const F = (n) => new Float32Array(n);
  const P = { x: F(max), y: F(max), z: F(max), vx: F(max), vy: F(max), vz: F(max), age: F(max), life: F(max), s0: F(max), s1: F(max),
    a: F(max), r: F(max), g: F(max), b: F(max), tile: F(max), rot: F(max), rv: F(max), gr: F(max), drag: F(max) };
  const ARR = Object.values(P);
  let n = 0, statics = 0;
  const SMAX = 24, S = new Float32Array(SMAX * 9); // lueurs de l'image : x, y, z, taille, r, v, b, a, case
  const pool = {
    mesh, max,
    get count() { return n; },
    /** Nouvelle particule ; false si la réserve est pleine. gr : gravité (> 0 tombe, < 0 monte), drag : freinage (1/s). */
    emit(x, y, z, vx, vy, vz, life, s0, s1, a, r, g, b, tile, gr = 0, drag = 0) {
      if (n >= max) return false;
      const i = n++;
      P.x[i] = x; P.y[i] = y; P.z[i] = z; P.vx[i] = vx; P.vy[i] = vy; P.vz[i] = vz; P.age[i] = 0; P.life[i] = life;
      P.s0[i] = s0; P.s1[i] = s1; P.a[i] = a; P.r[i] = r; P.g[i] = g; P.b[i] = b; P.tile[i] = tile;
      P.rot[i] = Math.random() * 6.283; P.rv[i] = (Math.random() - 0.5) * (tile === TILE_PUFF ? 0.5 : tile === TILE_NOTE ? 0.3 : 0);
      if (tile !== TILE_PUFF) P.rot[i] = tile === TILE_DROP ? 0 : (Math.random() - 0.5) * 0.35; // (flammes et notes : droites, à peine penchées)
      P.gr[i] = gr; P.drag[i] = drag;
      return true;
    },
    /** Instance fixe pour cette image seulement (lueur) : écrite après les particules vivantes. */
    stat(x, y, z, size, r, g, b, a, tile) {
      if (statics >= SMAX) return;
      const o = statics * 9;
      S[o] = x; S[o + 1] = y; S[o + 2] = z; S[o + 3] = size; S[o + 4] = r; S[o + 5] = g; S[o + 6] = b; S[o + 7] = a; S[o + 8] = tile;
      statics++;
    },
    update(dt) {
      const pa = aPos.array, ca = aCol.array, ma = aMisc.array;
      for (let i = 0; i < n; i++) {
        let age = P.age[i] + dt;
        if (age >= P.life[i]) {
          const j = --n;
          if (i !== j) for (let q = 0; q < ARR.length; q++) ARR[q][i] = ARR[q][j];
          i--; continue;
        }
        P.age[i] = age;
        const d = P.drag[i] > 0 ? Math.max(0, 1 - P.drag[i] * dt) : 1;
        P.vx[i] *= d; P.vz[i] *= d; P.vy[i] = (P.vy[i] - P.gr[i] * dt) * (P.gr[i] < 0 ? d : 1);
        P.x[i] += P.vx[i] * dt; P.y[i] += P.vy[i] * dt; P.z[i] += P.vz[i] * dt;
        P.rot[i] += P.rv[i] * dt;
        const t = age / P.life[i];
        const o = i * 4;
        pa[o] = P.x[i]; pa[o + 1] = P.y[i]; pa[o + 2] = P.z[i]; pa[o + 3] = P.s0[i] + (P.s1[i] - P.s0[i]) * t;
        const fade = Math.min(1, t / 0.1, (1 - t) / 0.6);
        ca[o] = P.r[i]; ca[o + 1] = P.g[i]; ca[o + 2] = P.b[i]; ca[o + 3] = P.a[i] * fade;
        ma[i * 2] = P.rot[i]; ma[i * 2 + 1] = P.tile[i];
      }
      // lueurs de l'image, à la suite des vivantes
      let st = 0;
      for (let j = 0; j < statics && n + st < max; j++, st++) {
        const k = n + st, o = j * 9;
        pa[k * 4] = S[o]; pa[k * 4 + 1] = S[o + 1]; pa[k * 4 + 2] = S[o + 2]; pa[k * 4 + 3] = S[o + 3];
        ca[k * 4] = S[o + 4]; ca[k * 4 + 1] = S[o + 5]; ca[k * 4 + 2] = S[o + 6]; ca[k * 4 + 3] = S[o + 7];
        ma[k * 2] = 0; ma[k * 2 + 1] = S[o + 8];
      }
      const total = Math.min(max, n + st);
      geo.instanceCount = total;
      mesh.visible = total > 0;
      if (total) {
        aPos.clearUpdateRanges(); aCol.clearUpdateRanges(); aMisc.clearUpdateRanges();
        aPos.addUpdateRange(0, total * 4); aCol.addUpdateRange(0, total * 4); aMisc.addUpdateRange(0, total * 2);
        aPos.needsUpdate = true; aCol.needsUpdate = true; aMisc.needsUpdate = true;
      }
      statics = 0;
    },
    clear() { n = 0; statics = 0; geo.instanceCount = 0; },
    dispose() { mesh.removeFromParent(); geo.dispose(); mat.dispose(); },
  };
  return pool;
}

// ---- feu : murs noircis et nappes de flammes. Un petit bruit lissé répétable (64 × 64) sert aux deux.
const WALL_VERT = /* glsl */`
attribute vec4 iA;   // centre de la baie x, y, z ; graine
attribute vec4 iB;   // normale x, z ; demi-largeur, demi-hauteur de la baie
attribute vec4 iC;   // place du mur à gauche, à droite, au-dessus ; suie 0..1
attribute float iK;  // feu 0..1
varying vec2 vQ; varying vec4 vB; varying vec4 vS;
#include <fog_pars_vertex>
void main() {
  vec3 n = vec3(iB.x, 0.0, iB.y), t = vec3(iB.y, 0.0, -iB.x);
  float dn = iB.w + 1.4;
  vQ = vec2(mix(-iC.x, iC.y, position.x + 0.5), mix(-dn, iC.z, position.y + 0.5));
  vec3 p = iA.xyz + t * vQ.x + vec3(0.0, vQ.y, 0.0) + n * 0.05;
  vB = vec4(iB.zw, iC.z, iA.w); vS = vec4(iC.w, iK, iC.xy);
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const WALL_FRAG = /* glsl */`
uniform sampler2D uNoise; uniform float uT, uGain;
varying vec2 vQ; varying vec4 vB; varying vec4 vS;
#include <fog_pars_fragment>
void main() {
  float hw = vB.x, hh = vB.y, soot = vS.x, k = vS.y;
  float n = texture2D(uNoise, vQ * 0.13 + vB.w).r, n2 = texture2D(uNoise, vQ * vec2(0.5, 0.17) + vB.w * 1.7).r;
  // halo autour de la baie, puis panache qui monte et s'élargit au-dessus du linteau
  vec2 d2 = max(abs(vQ) - vec2(hw, hh), 0.0);
  float d = length(d2), up = max(vQ.y - hh * 0.3, 0.0), len = (1.6 + 4.0 * soot) * (0.75 + 0.5 * n);
  float halo = 1.0 - smoothstep(0.0, 0.4 + 1.5 * soot * (0.5 + n), d);
  float half_ = hw + 0.4 + up * 0.26 + (n - 0.5) * 0.9;
  float plume = step(0.001, up) * (1.0 - smoothstep(half_ * 0.45, half_ + 0.55, abs(vQ.x))) * (1.0 - smoothstep(len * 0.35, len, up));
  float a = clamp(max(halo * 0.9, plume * (0.78 + 0.45 * n2)), 0.0, 0.93) * smoothstep(0.0, 0.25, soot);
  // jamais de bord net au bout du mur
  a *= smoothstep(0.0, 0.3, vQ.x + vS.z) * smoothstep(0.0, 0.3, vS.w - vQ.x) * smoothstep(0.0, 0.5, vB.z - vQ.y) * smoothstep(0.0, 0.5, vQ.y + hh + 1.4);
  vec3 c = vec3(0.016, 0.013, 0.011) * (0.7 + 0.8 * n2);
  // baie : vitres éclatées, pièce en feu (ou noire une fois éteinte), restes du châssis
  float w = max(fwidth(vQ.x) + fwidth(vQ.y), 0.001);
  float in_ = smoothstep(-w, w, hw - abs(vQ.x)) * smoothstep(-w, w, hh - abs(vQ.y)) * smoothstep(0.02, 0.12, soot);
  if (in_ > 0.0) {
    float f1 = texture2D(uNoise, vec2(vQ.x * 0.32 + vB.w, vQ.y * 0.2 - uT * 0.55)).r, f2 = texture2D(uNoise, vec2(vQ.x * 0.7 - vB.w, vQ.y * 0.45 - uT * 0.95)).r;
    float h = clamp((f1 * 0.65 + f2 * 0.35) * 1.5 - 0.1 - 0.28 * (vQ.y / hh), 0.0, 1.0);
    vec3 fire = mix(vec3(0.75, 0.07, 0.008), mix(vec3(2.0, 0.52, 0.045), vec3(2.9, 1.75, 0.5), smoothstep(0.55, 0.95, h)), smoothstep(0.1, 0.55, h));
    float bar = max(1.0 - smoothstep(0.03, 0.03 + w, abs(vQ.x)), 1.0 - smoothstep(0.025, 0.025 + w, abs(vQ.y - hh * 0.42)));
    vec3 room = mix(vec3(0.012, 0.01, 0.009), fire, smoothstep(0.02, 0.35, k)) * (1.0 - 0.9 * bar);
    c = mix(c, room, in_); a = mix(a, 0.97, in_);
  }
  if (a < 0.004) discard;
  gl_FragColor = vec4(c * uGain, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;
const SHEET_VERT = /* glsl */`
attribute vec4 iA;   // pied de la nappe x, y, z ; graine
attribute vec4 iB;   // normale x, z ; largeur, hauteur
attribute vec4 iC;   // - ; - ; - ; -
attribute float iK;  // feu 0..1
varying vec2 vQ; varying vec2 vS;
#include <fog_pars_vertex>
void main() {
  vec3 n = vec3(iB.x, 0.0, iB.y);
  vec3 to = cameraPosition - iA.xyz; float dh = max(length(to.xz), 0.01); to.xz /= dh;
  vec3 right = vec3(to.z, 0.0, -to.x);
  // vue de biais, la nappe se resserre (elle sort du mur) ; vue d'en bas, elle se couche un peu vers la rue
  float face = abs(to.x * n.x + to.z * n.z), tilt = clamp(to.y / max(dh, 1.0) * 0.16, -0.2, 0.0);
  vQ = vec2(position.x * 2.0, position.y + 0.5); vS = vec2(iA.w, iK);
  vec3 p = iA.xyz + right * (position.x * iB.z * (0.72 + 0.28 * face)) + vec3(0.0, vQ.y * iB.w, 0.0);
  p += n * (0.2 + vQ.y * (0.3 + (0.06 - tilt) * iB.w)) + vec3(0.55, 0.0, 0.3) * vQ.y * vQ.y * 0.08 * iB.w;
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const SHEET_FRAG = /* glsl */`
uniform sampler2D uNoise; uniform float uT, uGain;
varying vec2 vQ; varying vec2 vS;
#include <fog_pars_fragment>
void main() {
  float x = vQ.x, y = vQ.y, s = vS.x;
  float n1 = texture2D(uNoise, vec2(x * 0.17 + s, y * 0.24 - uT * 0.42)).r;
  float n2 = texture2D(uNoise, vec2(x * 0.42 - s * 1.3, y * 0.5 - uT * 0.88)).r;
  float n3 = texture2D(uNoise, vec2(x * 0.9 + s * 2.1, y * 1.1 - uT * 1.5)).r;
  float n = n1 * 0.5 + n2 * 0.33 + n3 * 0.17;
  // silhouette : large au pied, effilée en haut, déchirée par le bruit de plus en plus fort avec la hauteur
  float xw = x + (n1 - 0.5) * 0.55 * y;
  float prof = (0.4 + 0.6 * smoothstep(0.02, 0.34, y)) * pow(max(1.0 - y, 0.0), 0.5);
  float h = (prof - abs(xw)) * 1.7 + (n - 0.5) * (0.9 + 2.0 * y) - 0.12 * y;
  h *= smoothstep(0.0, 0.1, y - 0.06 * n2) * smoothstep(0.0, 0.14, 1.0 - y) * smoothstep(0.0, 0.12, 1.0 - abs(x));
  float a = smoothstep(0.02, 0.2, h) * 0.97;
  if (a < 0.01) discard;
  // couleur : bord rouge orangé, corps orange veiné, cœur jaune (presque blanc seulement au pied)
  float hot = h * (0.62 - 0.3 * y) + (n2 * 0.6 + n3 * 0.4 - 0.5) * 1.1;
  vec3 c = mix(vec3(1.15, 0.085, 0.006), vec3(1.9, 0.36, 0.022), smoothstep(-0.1, 0.22, hot));
  c = mix(c, vec3(2.5, 0.95, 0.09), smoothstep(0.25, 0.62, hot));
  c = mix(c, vec3(3.0, 2.1, 0.7), smoothstep(0.72, 1.25, hot));
  gl_FragColor = vec4(c * uGain, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;
/** Bruit de valeur lissé, répétable, 2 octaves (texture d'un canal, faite une fois). */
function makeNoise(THREE) {
  const N = 64, L = new Float32Array(N * N), data = new Uint8Array(N * N * 4);
  let q = 11; const r = () => { q = (q * 16807) % 2147483647; return q / 2147483647; };
  for (const [c, amp] of [[8, 0.65], [16, 0.35]]) {
    const g = new Float32Array(c * c); for (let i = 0; i < g.length; i++) g[i] = r();
    const f = c / N, sm = (u) => u * u * (3 - 2 * u);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const gx = x * f, gy = y * f, x0 = gx | 0, y0 = gy | 0, u = sm(gx - x0), v = sm(gy - y0), x1 = (x0 + 1) % c, y1 = (y0 + 1) % c;
      L[y * N + x] += amp * ((g[y0 * c + x0] * (1 - u) + g[y0 * c + x1] * u) * (1 - v) + (g[y1 * c + x0] * (1 - u) + g[y1 * c + x1] * u) * v);
    }
  }
  let lo = 1, hi = 0; for (const v of L) { if (v < lo) lo = v; if (v > hi) hi = v; }
  for (let i = 0; i < L.length; i++) { const v = Math.round(((L[i] - lo) / (hi - lo)) * 255); data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v; data[i * 4 + 3] = 255; }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true; tex.needsUpdate = true;
  return tex;
}
/** Quads instanciés redonnés à chaque image (add) puis téléversés (flush) : tableaux préalloués, un appel de rendu. */
function createQuads(THREE, scene, uniforms, vert, frag, max, name, order) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const at = (n) => new THREE.InstancedBufferAttribute(new Float32Array(max * n), n).setUsage(THREE.DynamicDrawUsage);
  const A = at(4), B = at(4), C = at(4), K = at(1);
  geo.setAttribute('iA', A); geo.setAttribute('iB', B); geo.setAttribute('iC', C); geo.setAttribute('iK', K);
  geo.instanceCount = 0;
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog]), vertexShader: vert, fragmentShader: frag,
    transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
  Object.assign(mat.uniforms, uniforms); // (temps et bruit partagés par les deux matériaux)
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name; mesh.frustumCulled = false; mesh.renderOrder = order; mesh.castShadow = mesh.receiveShadow = false; mesh.visible = false;
  scene.add(mesh);
  let n = 0;
  return {
    get count() { return geo.instanceCount; },
    add(a0, a1, a2, a3, b0, b1, b2, b3, c0, c1, c2, c3, k) {
      if (n >= max) return;
      const o = n * 4, a = A.array, b = B.array, c = C.array;
      a[o] = a0; a[o + 1] = a1; a[o + 2] = a2; a[o + 3] = a3; b[o] = b0; b[o + 1] = b1; b[o + 2] = b2; b[o + 3] = b3;
      c[o] = c0; c[o + 1] = c1; c[o + 2] = c2; c[o + 3] = c3; K.array[n++] = k;
    },
    flush() {
      geo.instanceCount = n; mesh.visible = n > 0;
      if (n) A.needsUpdate = B.needsUpdate = C.needsUpdate = K.needsUpdate = true; // (quelques quads : tampon entier)
      n = 0;
    },
    dispose() { mesh.removeFromParent(); geo.dispose(); mat.dispose(); },
  };
}

export function createEventsFx(ctx) {
  const { THREE, scene } = ctx;
  const low = ctx.quality === 'low', mid = ctx.quality === 'medium';
  const tex = makeAtlas(THREE);
  // fumée / eau / notes : fusion normale ; flammes : fusion normale, couleurs > 1 (lisibles sur une façade claire en plein
  // jour, le bloom fait la lueur) ; lueurs : additive
  const soft = createPool(THREE, scene, tex, low ? 170 : mid ? 300 : 420, false, 'evenements:fumee', 23);
  const flame = createPool(THREE, scene, tex, low ? 70 : mid ? 120 : 170, false, 'evenements:flammes', 25);
  const hot = createPool(THREE, scene, tex, 24, true, 'evenements:lueurs', 26);
  // feu : murs noircis (avant les particules) et nappes de flammes (entre la fumée et les langues) ; 3 fenêtres par feu
  const noise = makeNoise(THREE), uT = { value: 0 }, uNoise = { value: noise }, uGain = { value: 1 }; // uGain : flammes retenues la nuit (exposition plus forte)
  const walls = createQuads(THREE, scene, { uT, uNoise, uGain }, WALL_VERT, WALL_FRAG, 32, 'evenements:murs', 2);
  const sheets = createQuads(THREE, scene, { uT, uNoise, uGain }, SHEET_VERT, SHEET_FRAG, 16, 'evenements:nappes', 24);
  const rate = low ? 0.55 : mid ? 0.8 : 1;
  /** Nombre de particules à émettre cette image pour un débit (par s) ; reste accumulé dans o[f] (objet de l'appelant). */
  function due(o, f, perSec, dt) {
    let a = (o[f] || 0) + perSec * dt;
    const n = Math.floor(a);
    o[f] = a - n;
    return n;
  }
  const rnd = (a, b) => a + Math.random() * (b - a);
  let night = 0; // 0 jour .. 1 nuit (lu par la fumée : plus sombre la nuit, éclairée par les flammes)

  /** Mur autour d'une fenêtre pour cette image : suie (0..1) et baie embrasée (k) ou noire. */
  function scorch(w, soot, k) {
    if (soot > 0.01) walls.add(w.x, w.y, w.z, w.seed, w.nx, w.nz, w.hw, w.hh, Math.min(w.lft, w.hw + 2.6), Math.min(w.rgt, w.hw + 2.6), Math.min(w.up, w.hh + 6), soot, k);
  }
  /**
   * Feu à une fenêtre : nappe de flammes qui déborde de la baie et lèche le mur (3 à 7 m), langues qui s'en détachent,
   * braises, fumée noire et épaisse au ras du linteau, colonne qui penche avec le vent (visible à 400 m et plus).
   * camD = distance caméra : la nappe grossit au-delà de 120 m (la couleur reste lisible au-dessus des toits) et les petites
   * particules disparaissent (langues et braises au-delà de 110 m) ; dès 150 m, la colonne est plus large et plus haute.
   */
  function fire(w, k, dt, camD, acc, main) {
    if (!(k > 0.01)) return;
    const { x, y, z, nx, nz, hw, hh } = w, tx = -nz, tz = nx; // tangente à la façade
    const grow = 1 + Math.max(0, Math.min(1, (camD - 120) / 260)) * 0.7, big = main ? 1 : 0.72;
    const H = (hh * 1.2 + 1.2 + 4.6 * k) * big * grow, W = (hw * 2 + 0.9 + 2.0 * k) * big * grow;
    sheets.add(x + nx * 0.6, y - hh * 1.05, z + nz * 0.6, w.seed, nx, nz, W, H, 0, 0, 0, 0, k);
    if (camD < 110) {
      const nf = due(acc, 'f', (main ? 9 : 4) * k * rate, dt);
      for (let i = 0; i < nf; i++) {
        const l = rnd(-1, 1) * W * 0.28, up = rnd(0.1, 0.6) * H;
        flame.emit(x + tx * l + nx * rnd(0.5, 0.9), y + up, z + tz * l + nz * rnd(0.5, 0.9),
          nx * rnd(0.2, 0.7) + WIND_X * 0.5, rnd(2.8, 4.6), nz * rnd(0.2, 0.7) + WIND_Z * 0.5,
          rnd(0.45, 0.8), rnd(1.0, 1.7) * (0.5 + 0.5 * k), 0.25, 0.9, 1.7, 0.42, 0.03, TILE_FLAME, -0.6, 0.6);
      }
      // braises : points vifs qui montent en tourbillonnant, puis retombent
      const ne = due(acc, 'e', (main ? 15 : 5) * k * rate, dt);
      for (let i = 0; i < ne; i++) {
        flame.emit(x + tx * rnd(-1, 1) * (hw + 0.5) + nx * 0.8, y + rnd(0, 0.7) * H, z + tz * rnd(-1, 1) * (hw + 0.5) + nz * 0.8,
          nx * rnd(0.2, 1.8) + tx * rnd(-1.2, 1.2) + WIND_X, rnd(2, 5.5), nz * rnd(0.2, 1.8) + tz * rnd(-1.2, 1.2) + WIND_Z,
          rnd(1.3, 2.8), rnd(0.14, 0.26), 0.07, 1, 3.4, 1.15, 0.12, TILE_DROP, rnd(0.3, 2.2), 0.25);
      }
    }
    // fumée : noire quand le feu est fort, plus grise quand il faiblit
    const wide = camD > 150, lit = 1 - night * 0.72, grey = 0.06 + (1 - k) * 0.2;
    // au ras de la fenêtre : bouffées épaisses et courtes, poussées le long du mur (derrière les flammes)
    if (camD < 260) {
      const nb = due(acc, 'b', (main ? 7 : 3) * (0.35 + 0.65 * k) * rate, dt);
      for (let i = 0; i < nb; i++) {
        const c = grey * rnd(0.7, 1.6) * lit, l = rnd(-1, 1) * (hw + 0.5);
        soft.emit(x + tx * l + nx * rnd(0.3, 0.9), y + hh + rnd(-0.2, 1.6), z + tz * l + nz * rnd(0.3, 0.9), nx * rnd(0.1, 0.5) + WIND_X * 0.4, rnd(2.6, 4.2), nz * rnd(0.1, 0.5) + WIND_Z * 0.4,
          rnd(2.4, 3.8), rnd(2, 3), rnd(5, 7.5) * (0.6 + 0.4 * k), rnd(0.55, 0.75), c, c * 0.95, c * 0.92, TILE_PUFF, -0.05, 0.1);
      }
    }
    if (!main) return;
    const ns = due(acc, 's', (low ? 3.2 : 4.6) * (0.45 + 0.55 * k) * (low ? 1 : rate), dt);
    for (let i = 0; i < ns; i++) {
      const c = grey * rnd(0.85, 1.25) * lit;
      soft.emit(x + nx * 0.9 + tx * rnd(-0.6, 0.6), y + hh + rnd(1.0, 2.2), z + nz * 0.9 + tz * rnd(-0.6, 0.6),
        nx * rnd(0.4, 0.9) + WIND_X * rnd(0.3, 1.1), rnd(3.0, 4.2) * (wide ? 1.5 : 1), nz * rnd(0.4, 0.9) + WIND_Z * rnd(0.3, 1.1),
        low ? rnd(10, 13) : rnd(13, 17), wide ? rnd(5, 7) : rnd(2.8, 3.8), (wide ? rnd(27, 35) : rnd(12, 16)) * (0.6 + 0.4 * k),
        wide ? rnd(0.8, 0.92) : rnd(0.68, 0.85), c, c * 0.97, c * 0.95, TILE_PUFF, -0.05, 0.06);
    }
    // lueur : douce le jour, franche la nuit (sprite additif ; le bloom fait le reste) ; la nuit, le bas de la colonne de
    // fumée rougeoie au-dessus des toits (repère lisible de loin, même pour une fenêtre basse)
    const ga = (0.1 + night * 0.16) * k;
    hot.stat(x + nx * 1.2, y + 1.2, z + nz * 1.2, (camD > 260 ? 16 : 10) * (0.6 + 0.4 * k), 1.6, 0.4, 0.06, ga, TILE_PUFF);
    if (night > 0.3) {
      hot.stat(x + nx * 2.5, y - 2.5, z + nz * 2.5, 16 * k, 1.0, 0.42, 0.12, 0.08 * night * k, TILE_PUFF);
      hot.stat(x + nx * 2 + WIND_X * 2, y + 8, z + nz * 2 + WIND_Z * 2, (wide ? 28 : 20) * k, 1.0, 0.38, 0.1, 0.09 * night * k, TILE_PUFF);
    }
  }
  /** Vapeur blanche qui jaillit quand l'eau touche le feu (devant les flammes : réserve « flammes »). */
  function hiss(w, dt, k, acc) {
    const n = due(acc, 'w', (low ? 7 : 12) * rate, dt), c = 0.95 * (1 - night * 0.55);
    for (let i = 0; i < n; i++) {
      const l = rnd(-1, 1) * (w.hw + 0.5);
      flame.emit(w.x - w.nz * l + w.nx * rnd(0.6, 1.1), w.y + rnd(-0.6, 1) * w.hh, w.z + w.nx * l + w.nz * rnd(0.6, 1.1),
        w.nx * rnd(0.6, 1.8) + WIND_X * 0.4, rnd(1.8, 3.4), w.nz * rnd(0.6, 1.8) + WIND_Z * 0.4,
        rnd(1.6, 2.8), rnd(0.9, 1.5), rnd(3.4, 5.2) * (0.7 + 0.3 * k), 0.62, c, c, c, TILE_PUFF, -0.04, 0.35);
    }
  }
  /** Vapeur blanche après l'extinction (k décroît de 1 à 0). */
  function steam(x, y, z, dt, k, acc) {
    const n = due(acc, 'v', 3 * k * rate, dt);
    const c = 0.82 * (1 - night * 0.6);
    for (let i = 0; i < n; i++) soft.emit(x + rnd(-0.4, 0.4), y + rnd(0.3, 1), z + rnd(-0.4, 0.4), WIND_X * 0.4, rnd(1.2, 2), WIND_Z * 0.4, rnd(6, 9), rnd(1.2, 1.8), rnd(5, 7), 0.42 * k + 0.1, c, c, c, TILE_PUFF, -0.04, 0.1);
  }
  /** Petite fumée de capot (accident). */
  function hood(x, y, z, dt, acc) {
    const n = due(acc, 'h', 2.4 * rate, dt);
    const c = 0.7 * (1 - night * 0.6);
    for (let i = 0; i < n; i++) soft.emit(x + rnd(-0.3, 0.3), y, z + rnd(-0.3, 0.3), rnd(-0.2, 0.2) + WIND_X * 0.2, rnd(0.7, 1.2), rnd(-0.2, 0.2) + WIND_Z * 0.2, rnd(3, 4.2), rnd(0.4, 0.7), rnd(2.2, 3.2), 0.38, c, c, c, TILE_PUFF, -0.03, 0.3);
  }
  /** Une note de musique qui s'envole en se balançant. */
  const NOTE_COL = [[1, 0.84, 0.3], [0.55, 0.85, 1], [1, 0.55, 0.75], [0.6, 1, 0.65]];
  function note(x, y, z) {
    const c = NOTE_COL[(Math.random() * NOTE_COL.length) | 0];
    soft.emit(x + rnd(-0.3, 0.3), y, z + rnd(-0.3, 0.3), rnd(-0.35, 0.35), rnd(0.55, 0.85), rnd(-0.35, 0.35), rnd(2.2, 3), 0.45, 0.6, 1, c[0], c[1], c[2], TILE_NOTE, 0, 0.4);
  }
  function glow(x, y, z, size, r, g, b, a) { hot.stat(x, y, z, size, r, g, b, a, TILE_PUFF); }

  // ---------------------------------------------------------------- jets d'eau
  const jets = new Map(); // clé -> { fx, fy, fz, tx, ty, tz, t }
  function spray(key, from, to) {
    if (!from || !to) { jets.delete(key); return; }
    if (!Number.isFinite(from.x + from.y + from.z + to.x + to.y + to.z)) return;
    let j = jets.get(key);
    if (!j) { j = { fx: 0, fy: 0, fz: 0, tx: 0, ty: 0, tz: 0, t: 0, a: 0, m: 0 }; jets.set(key, j); }
    j.fx = from.x; j.fy = from.y; j.fz = from.z; j.tx = to.x; j.ty = to.y; j.tz = to.z; j.t = 0;
  }
  function cutNear(x, y, z, r) {
    for (const [k, j] of jets) if ((j.tx - x) ** 2 + (j.ty - y) ** 2 + (j.tz - z) ** 2 < r * r) jets.delete(k);
  }
  let jdt = 0;
  /** Un jet (Map.forEach : pas d'itérateur alloué par image). */
  function stepJet(j, k) {
    j.t += jdt;
    if (j.t > JET_TTL) { jets.delete(k); return; }
    const dx = j.tx - j.fx, dy = j.ty - j.fy, dz = j.tz - j.fz, d = Math.hypot(dx, dz);
    // trajectoire balistique : durée de vol selon la portée, vitesse initiale qui arrive pile sur la cible
    const T = Math.max(0.45, Math.min(1.5, Math.hypot(d, dy) / 16));
    const vx = dx / T, vz = dz / T, vy = dy / T + 0.5 * G * T;
    const n = due(j, 'a', (low ? 26 : 46) * rate, jdt);
    for (let i = 0; i < n; i++) {
      const s = rnd(0.96, 1.04), u = Math.random() * jdt; // (u : départs étalés dans l'image, jet continu et non en chapelet)
      soft.emit(j.fx + vx * u, j.fy + vy * u, j.fz + vz * u, vx * s + rnd(-0.25, 0.25), (vy - G * u) * s + rnd(-0.2, 0.2), vz * s + rnd(-0.25, 0.25), T * rnd(0.97, 1.06) - u, 0.36, 0.95, 0.9, 0.6, 0.8, 1, TILE_DROP, G, 0); // (gouttes un peu grosses et bleutées : jet lisible en plein jour, même devant une façade blanche)
    }
    // brume à l'impact
    const m = due(j, 'm', (low ? 3 : 6) * rate, jdt);
    for (let i = 0; i < m; i++) soft.emit(j.tx + rnd(-0.5, 0.5), j.ty + rnd(-0.3, 0.3), j.tz + rnd(-0.5, 0.5), rnd(-0.6, 0.6), rnd(-0.2, 0.6), rnd(-0.6, 0.6), rnd(0.9, 1.4), 0.6, 2.2, 0.3, 0.92, 0.95, 1, TILE_PUFF, 0.5, 1.2);
  }
  function updateJets(dt) { if (!jets.size) return; jdt = dt; jets.forEach(stepJet); }

  // ---------------------------------------------------------------- objets 3D partagés
  const shared = {};
  const std = (hex, extra) => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.85, metalness: 0, ...extra });
  /** Chat roux procédural (≈ 0,6 m du nez à la queue, un peu plus gros que nature : lisible de loin). Origine sous les pattes, regard vers -Z. */
  function makeCat() {
    if (!shared.cat) {
      const fur = std('#d9822b'), pale = std('#f3d7b0'), dark = std('#2a1a10');
      const body = new THREE.SphereGeometry(0.16, 12, 9); body.scale(1, 0.95, 1.55);
      const head = new THREE.SphereGeometry(0.13, 12, 9);
      const ear = new THREE.ConeGeometry(0.05, 0.1, 6);
      const leg = new THREE.CylinderGeometry(0.035, 0.03, 0.18, 6);
      const tail = new THREE.CylinderGeometry(0.03, 0.022, 0.42, 6); tail.translate(0, 0.21, 0);
      const eye = new THREE.SphereGeometry(0.022, 6, 5);
      const muzzle = new THREE.SphereGeometry(0.065, 8, 6); muzzle.scale(1.2, 0.8, 0.8);
      shared.cat = { fur, pale, dark, body, head, ear, leg, tail, eye, muzzle };
    }
    const S = shared.cat, g = new THREE.Group();
    g.name = 'evenement:chat';
    const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.castShadow = !low; g.add(m); return m; };
    add(S.body, S.fur, 0, 0.3, 0.04);
    add(S.head, S.fur, 0, 0.44, -0.24);
    add(S.muzzle, S.pale, 0, 0.41, -0.34);
    add(S.ear, S.fur, -0.07, 0.55, -0.24, 0, 0, 0.25);
    add(S.ear, S.fur, 0.07, 0.55, -0.24, 0, 0, -0.25);
    add(S.eye, S.dark, -0.05, 0.47, -0.355);
    add(S.eye, S.dark, 0.05, 0.47, -0.355);
    const legs = []; // (avant gauche, avant droite, arrière gauche, arrière droite)
    for (const [x, z] of [[-0.08, -0.12], [0.08, -0.12], [-0.08, 0.18], [0.08, 0.18]]) legs.push(add(S.leg, S.fur, x, 0.09, z));
    const tail = add(S.tail, S.fur, 0, 0.32, 0.26, 0.9, 0, 0);
    g.userData.tail = tail; g.userData.legs = legs;
    return g;
  }
  /** Triangle de signalisation rouge (≈ 0,45 m), posé debout. Origine au sol. */
  function makeTriangle() {
    if (!shared.tri) {
      const sh = new THREE.Shape(), r0 = 0.26, r1 = 0.17;
      const P = (r, a) => [Math.cos(a) * r, Math.sin(a) * r];
      const A = Math.PI / 2, B = A + 2.094, C = A + 4.189;
      sh.moveTo(...P(r0, A)); sh.lineTo(...P(r0, B)); sh.lineTo(...P(r0, C)); sh.closePath();
      const hole = new THREE.Path(); hole.moveTo(...P(r1, A)); hole.lineTo(...P(r1, C)); hole.lineTo(...P(r1, B)); hole.closePath();
      sh.holes.push(hole);
      const geo = new THREE.ShapeGeometry(sh); geo.translate(0, 0.2, 0);
      const feet = new THREE.BoxGeometry(0.34, 0.02, 0.14); feet.translate(0, 0.01, 0);
      shared.tri = { geo, feet, mat: std('#ff2a1f', { emissive: '#ff2a1f', emissiveIntensity: 0.35, side: THREE.DoubleSide }), base: std('#333') };
    }
    const g = new THREE.Group();
    g.name = 'evenement:triangle';
    g.add(new THREE.Mesh(shared.tri.geo, shared.tri.mat), new THREE.Mesh(shared.tri.feet, shared.tri.base));
    return g;
  }
  /** Guitare (caisse + manche), à accrocher devant le buste d'un personnage, et son étui ouvert posé au sol. */
  function makeGuitar() {
    if (!shared.gtr) {
      const body = new THREE.CylinderGeometry(0.2, 0.2, 0.09, 14); body.rotateX(Math.PI / 2);
      const neck = new THREE.BoxGeometry(0.05, 0.5, 0.03); neck.translate(0, 0.42, 0);
      const caseG = new THREE.BoxGeometry(0.42, 0.08, 1.0); caseG.translate(0, 0.04, 0);
      const lining = new THREE.BoxGeometry(0.36, 0.01, 0.92); lining.translate(0, 0.085, 0);
      shared.gtr = { body, neck, caseG, lining, wood: std('#b86a2e'), dark: std('#3a2416'), black: std('#151515'), red: std('#8a1530') };
    }
    const S = shared.gtr, gtr = new THREE.Group(), box = new THREE.Group();
    gtr.add(new THREE.Mesh(S.body, S.wood), new THREE.Mesh(S.neck, S.dark));
    box.add(new THREE.Mesh(S.caseG, S.black), new THREE.Mesh(S.lining, S.red));
    gtr.name = 'evenement:guitare'; box.name = 'evenement:etui';
    return { guitar: gtr, box };
  }

  return {
    fire, scorch, hiss, steam, hood, note, glow, spray, cutNear, makeCat, makeTriangle, makeGuitar,
    /** Facteur de nuit 0..1 (fumée plus sombre, lueurs plus fortes). */
    setNight(k) { night = Math.max(0, Math.min(1, k)); uGain.value = 1 - 0.45 * night; },
    get jets() { return jets.size; },
    update(dt) {
      updateJets(dt);
      soft.update(dt);
      flame.update(dt);
      hot.update(dt);
      uT.value = (uT.value + dt) % 1000;
      walls.flush(); sheets.flush();
    },
    get stats() { return { soft: soft.count, flame: flame.count, jets: jets.size, windows: sheets.count, walls: walls.count }; },
    dispose() {
      soft.dispose(); flame.dispose(); hot.dispose(); walls.dispose(); sheets.dispose(); tex.dispose(); noise.dispose(); jets.clear();
    },
  };
}
