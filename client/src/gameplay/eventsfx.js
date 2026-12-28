// Événements de la ville — mise en scène (lot A) : flammes, fumée, jets d'eau, notes de musique, lueurs, chat,
// triangle de signalisation, guitare. Aucun lien avec le gameplay : events.js décide, ce module dessine.
//
// Contrat : createEventsFx(ctx) -> {
//   fire(w, k, dt, camD, acc, main)      feu à la fenêtre w (rideaux de langues, flammèches, braises, fumée ; k = intensité 0..1 ;
//                                        main false : fenêtre voisine, sans colonne de fumée ni lueur propres)
//   scorch(w, soot, k, eau)              mur autour de la fenêtre w pour CETTE image : suie (0..1), baie embrasée (k) ou noircie,
//                                        lueur sur la pierre, eau 0..1 (mur foncé, coulures jusqu'à w.dn m sous le centre de la baie)
//   hiss(w, dt, k, acc), puff(w, n, s)   vapeur blanche : l'eau touche le feu ; bouffées d'un coup
//   steam(x, y, z, dt, k, acc)           fumée blanche résiduelle (feu éteint)
//   (w : { x, y, z centre de la baie au nu du mur, nx, nz normale vers la rue, hw, hh demi-largeur et demi-hauteur de la baie,
//    lft, rgt, up place libre du mur à gauche, à droite et au-dessus (m, depuis le centre), seed })
//   hood(x, y, z, dt, acc)               petite fumée de capot (accident)
//   (acc : objet de l'appelant qui garde les restes d'émission d'une image à l'autre — aucune allocation)
//   note(x, y, z)                        une note de musique qui s'envole (concert)
//   glow(x, y, z, size, r, g, b, a)      lueur additive pour CETTE image (à rappeler chaque image)
//   spray(key, from|null, to, force)     jet d'eau continu entre deux points (waterjet.js ; from null : coupe le jet, l'eau déjà
//                                        partie finit son vol) ; expire sans rappel en 60 s
//   cutNear(x, y, z, r)                  coupe les jets qui visent à moins de r m de ce point
//   prepareFire()                        programmes du feu et de l'eau compilés d'avance (sans effet la deuxième fois)
//   makeCat(robe), makePerch(arbre, azimut)   chat animé et sa branche (cat.js) ; prepareCat() construit le maillage d'avance
//   makeTriangle(), makeGuitar()         objets 3D (géométries et matériaux partagés)
//   update(dt)                           simule et téléverse les particules ; stats ; dispose()
// }
// Particules : trois tampons d'instances (fumée, eau, notes ; flammes ; lueurs additives), quads
// orientés vers la caméra dans le vertex shader, atlas canvas 2 × 2 dessiné une fois. Tableaux typés préalloués,
// rien n'est alloué par image ; aucune lumière dynamique (les flammes dépassent 1 : le bloom fait la lueur).
// Feu : deux tampons de plus (createQuads), « murs » (suie et baie embrasée, posé sur la façade) et
// « nappes » (langues de feu procédurales, trois rideaux par fenêtre) ; un appel de rendu chacun. Eau : waterjet.js, deux appels.
// Son du feu et du jet : firesound.js.

import { createCatKit } from './cat.js';
import { createWaterJets } from './waterjet.js';
import { GRAV, jetArc } from './firepure.js';
import { createFireSound } from './firesound.js';

const TILE_PUFF = 0, TILE_FLAME = 1, TILE_DROP = 2, TILE_NOTE = 3;
const JET_TTL = 60;            // s : un jet non rappelé s'éteint seul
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
attribute vec4 iK;   // feu 0..1, eau sur le mur 0..1, hauteur de mur sous la baie (depuis son centre), -
varying vec2 vQ; varying vec4 vB; varying vec4 vS; varying vec2 vW;
#include <fog_pars_vertex>
void main() {
  vec3 n = vec3(iB.x, 0.0, iB.y), t = vec3(iB.y, 0.0, -iB.x);
  float dn = max(iB.w + 1.4, iK.z); vW = vec2(iK.y, dn);
  vQ = vec2(mix(-iC.x, iC.y, position.x + 0.5), mix(-dn, iC.z, position.y + 0.5));
  vec3 p = iA.xyz + t * vQ.x + vec3(0.0, vQ.y, 0.0) + n * 0.05;
  vB = vec4(iB.zw, iC.z, iA.w); vS = vec4(iC.w, iK.x, iC.xy);
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const WALL_FRAG = /* glsl */`
uniform sampler2D uNoise; uniform float uT, uGain, uNight;
varying vec2 vQ; varying vec4 vB; varying vec4 vS; varying vec2 vW;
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
  // eau : le mur fonce là où le jet frappe, puis l'eau descend en coulures inégales, avec des filets brillants qui défilent
  float ends = smoothstep(0.0, 0.4, vQ.x + vS.z) * smoothstep(0.0, 0.4, vS.w - vQ.x);
  if (vW.x > 0.01) {
    float co = texture2D(uNoise, vec2(vQ.x * 0.21 + vB.w * 3.1, 0.37)).r, fi = texture2D(uNoise, vec2(vQ.x * 0.83 - vB.w, 0.71)).r;
    float run = max(vW.y * (0.25 + 0.95 * co) * vW.x, 0.05), below = clamp((-vQ.y - hh) / run, 0.0, 1.0);
    float wide = 1.0 - smoothstep(hw + 0.7, hw + 2.1, abs(vQ.x) + (fi - 0.5) * 0.7);
    float wetm = wide * (1.0 - smoothstep(hh + 0.8, hh + 2.0, vQ.y + (co - 0.5))) * (1.0 - smoothstep(0.72, 1.0, below)) * smoothstep(0.0, 0.6, vQ.y + vW.y) * ends * min(1.0, vW.x * 2.0);
    float fil = smoothstep(0.66, 0.92, texture2D(uNoise, vec2(vQ.x * 1.9 + vB.w, vQ.y * 0.09 + uT * 0.33)).r * 0.55 + fi * 0.5) * wetm * step(vQ.y, hh);
    float aw = wetm * 0.42, m = 1.0 - (1.0 - a) * (1.0 - aw);
    c = mix(c, vec3(0.03, 0.036, 0.045), aw / max(m, 0.001) * (1.0 - a));
    a = m; c = mix(c, vec3(0.50, 0.60, 0.70) * (1.0 - 0.75 * uNight), fil * 0.55); a = max(a, fil * 0.5);
  }
  // lueur du feu sur la pierre : douce le jour, franche la nuit
  if (k > 0.01) {
    float dg = length(d2 * vec2(1.0, 0.75)), fl = 0.82 + 0.18 * sin(uT * 11.0 + vB.w * 20.0) * sin(uT * 7.3);
    float gl = k * (0.16 + 0.34 * uNight) * exp(-dg * 0.75) * fl * ends * smoothstep(0.0, 0.8, vB.z - vQ.y) * smoothstep(0.0, 0.8, vQ.y + vW.y);
    float m = 1.0 - (1.0 - a) * (1.0 - gl);
    c = mix(c, vec3(1.5, 0.42, 0.07), gl / max(m, 0.001)); a = m;
  }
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
// Une « nappe » = un rideau de langues de feu, posé sur la façade (tour 0) ou tourné vers la caméra (tour 1). Il naît dans la
// baie, sort au linteau, remonte en léchant le mur. Les langues sont comptées en mètres : jamais de gros ballon étiré.
const SHEET_VERT = /* glsl */`
attribute vec4 iA;   // pied de la nappe x, y, z ; graine
attribute vec4 iB;   // normale x, z ; largeur, hauteur
attribute vec4 iC;   // débord devant le mur (m), tour vers la caméra 0..1, demi-largeur de la baie, haut de la baie depuis le pied
attribute vec4 iK;   // feu 0..1
varying vec2 vM; varying vec4 vS; varying vec3 vK;
#include <fog_pars_vertex>
void main() {
  vec3 n = vec3(iB.x, 0.0, iB.y), t = vec3(iB.y, 0.0, -iB.x);
  vec3 to = cameraPosition - iA.xyz; to.y = 0.0; to /= max(length(to), 0.01);
  vec3 cr = vec3(to.z, 0.0, -to.x); if (dot(cr, t) < 0.0) cr = -cr;
  vec3 right = normalize(mix(t, cr, iC.y));
  float y = position.y + 0.5;
  vM = vec2(position.x * iB.z, y * iB.w); vS = vec4(iA.w, iB.w, iC.zw); vK = vec3(iK.x, iB.z * 0.5, iC.y);
  // débord : rien au pied (dans la pièce), au plus loin juste au-dessus du linteau, puis retour vers le mur
  float up = vM.y / max(iC.w, 0.1), o = up < 1.0 ? 0.08 + 0.92 * up * up : mix(1.0, 0.45, smoothstep(1.0, 3.2, up));
  vec3 p = iA.xyz + right * vM.x + vec3(0.0, vM.y, 0.0) + n * iC.x * o + vec3(0.55, 0.0, 0.3) * y * y * 0.05 * iB.w;
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const SHEET_FRAG = /* glsl */`
uniform sampler2D uNoise; uniform float uT, uGain, uNight;
varying vec2 vM; varying vec4 vS; varying vec3 vK;
#include <fog_pars_fragment>
float h1(float x) { return fract(sin(x * 91.17 + 3.1) * 4375.85); }
void main() {
  float X = vM.x, Y = vM.y, H = vS.y, s = vS.x * 17.0, u = Y / H;
  float n1 = texture2D(uNoise, vec2(X * 0.16 + s, Y * 0.10 - uT * 0.46)).r;
  float n2 = texture2D(uNoise, vec2(X * 0.44 - s, Y * 0.24 - uT * 0.98)).r;
  float n3 = texture2D(uNoise, vec2(X * 1.10 + s, Y * 0.60 - uT * 1.70)).r;
  float n = n1 * 0.42 + n2 * 0.36 + n3 * 0.22;
  float over = clamp(Y / vS.w, 0.0, 1.0);                           // 0 au pied de la baie, 1 au linteau
  float sway = (n1 - 0.5) * (0.25 + 1.5 * u) + sin(Y * 1.3 - uT * 5.0 + s) * 0.10 * u;
  // langues : trois rangées décalées, chacune avec sa hauteur qui monte et retombe
  float F = 0.0;
  for (int j = 0; j < 3; j++) {
    float fj = float(j), w = 0.92 - 0.20 * fj, q = (X + sway * (1.0 + 0.25 * fj)) / w + fj * 0.37 + s, id = floor(q), f = q - id - 0.5;
    float r = h1(id + fj * 31.0 + floor(s * 7.0)), ph = uT * (1.5 + 1.7 * r) + r * 40.0;
    float cx = abs((id + 0.5 - fj * 0.37 - s) * w), side = 1.0 - smoothstep(vS.z * 0.35, vK.y, cx);
    float hh = H * (0.18 + 0.82 * side) * (0.50 + 0.30 * r + 0.26 * sin(ph) * sin(ph * 0.63 + r * 9.0));
    float v = Y / max(hh, 0.05), tip = max(1.0 - v, 0.0);
    F = max(F, (0.60 * pow(tip, 0.62) + 0.10 - abs(f)) * 1.75 * step(v, 1.0) * smoothstep(0.0, 0.25, side + 0.1));
  }
  F += (n - 0.5) * (0.75 + 1.7 * u) - 0.10 * u;
  // au pied : bornée par les bords de la baie, elle ne s'élargit qu'en sortant
  F -= smoothstep(-0.12, 0.10, abs(X) - vS.z - max(over - 0.55, 0.0) * 2.4) * 1.2;
  F -= (1.0 - smoothstep(0.02, 0.18 + 0.75 * n2, Y)) * 0.95; // (pied déchiqueté : jamais de bord droit)
  F *= 1.0 - smoothstep(0.72, 1.0, u);
  float a = smoothstep(0.03, 0.19, F) * mix(0.96, 0.72, u);
  if (a < 0.01) discard;
  // couleur : lisière rouge sombre, corps orange veiné, cœur jaune clair près de la baie seulement
  float heat = F * (1.10 - 0.75 * u) + (n2 * 0.55 + n3 * 0.45 - 0.5) * 0.95 - 0.12;
  vec3 c = mix(vec3(0.85, 0.055, 0.005), vec3(1.75, 0.30, 0.018), smoothstep(-0.06, 0.22, heat));
  c = mix(c, vec3(2.35, 0.86, 0.075), smoothstep(0.24, 0.55, heat));
  c = mix(c, vec3(3.0, 2.05, 0.75), smoothstep(0.58, 1.0, heat) * (1.0 - 0.6 * u));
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
function createQuads(THREE, scene, uniforms, vert, frag, max, name, order, segs = 1) {
  const geo = new THREE.InstancedBufferGeometry();
  const pos = new Float32Array((segs + 1) * 6), idx = [];
  for (let i = 0; i <= segs; i++) { pos.set([-0.5, i / segs - 0.5, 0, 0.5, i / segs - 0.5, 0], i * 6); if (i < segs) idx.push(2 * i, 2 * i + 1, 2 * i + 3, 2 * i, 2 * i + 3, 2 * i + 2); }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  const at = (n) => new THREE.InstancedBufferAttribute(new Float32Array(max * n), n).setUsage(THREE.DynamicDrawUsage);
  const A = at(4), B = at(4), C = at(4), K = at(4);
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
    mesh,
    get count() { return geo.instanceCount; },
    add(a0, a1, a2, a3, b0, b1, b2, b3, c0, c1, c2, c3, k0, k1 = 0, k2 = 0, k3 = 0) {
      if (n >= max) return;
      const o = n++ * 4, a = A.array, b = B.array, c = C.array, k = K.array;
      a[o] = a0; a[o + 1] = a1; a[o + 2] = a2; a[o + 3] = a3; b[o] = b0; b[o + 1] = b1; b[o + 2] = b2; b[o + 3] = b3;
      c[o] = c0; c[o + 1] = c1; c[o + 2] = c2; c[o + 3] = c3; k[o] = k0; k[o + 1] = k1; k[o + 2] = k2; k[o + 3] = k3;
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
  const flame = createPool(THREE, scene, tex, low ? 110 : mid ? 190 : 270, false, 'evenements:flammes', 25);
  const hot = createPool(THREE, scene, tex, 24, true, 'evenements:lueurs', 26);
  // feu : murs noircis (avant les particules) et nappes de flammes (entre la fumée et les langues) ; 3 fenêtres par feu
  const noise = makeNoise(THREE), uT = { value: 0 }, uNoise = { value: noise }, uGain = { value: 1 }, uNight = { value: 0 }; // uGain : flammes retenues la nuit (exposition plus forte)
  const walls = createQuads(THREE, scene, { uT, uNoise, uGain, uNight }, WALL_VERT, WALL_FRAG, 32, 'evenements:murs', 2);
  const sheets = createQuads(THREE, scene, { uT, uNoise, uGain, uNight }, SHEET_VERT, SHEET_FRAG, 40, 'evenements:nappes', 24, 10);
  const water = createWaterJets(THREE, scene, { uT, uNoise, uNight }, 8);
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
  function scorch(w, soot, k, wet = 0) {
    if (soot > 0.01 || wet > 0.01) walls.add(w.x, w.y, w.z, w.seed, w.nx, w.nz, w.hw, w.hh, Math.min(w.lft, w.hw + 2.6), Math.min(w.rgt, w.hw + 2.6), Math.min(w.up, w.hh + 6), soot, k, wet, w.dn || 0);
  }
  /**
   * Feu à une fenêtre : nappe de flammes qui déborde de la baie et lèche le mur (3 à 7 m), langues qui s'en détachent,
   * braises, fumée noire et épaisse au ras du linteau, colonne qui penche avec le vent (visible à 400 m et plus).
   * camD = distance caméra : la nappe grossit au-delà de 120 m (la couleur reste lisible au-dessus des toits) et les petites
   * particules disparaissent (langues et braises au-delà de 110 m) ; dès 150 m, la colonne est plus large et plus haute.
   */
  function fire(w, k, dt, camD, acc, main, wet = 0) {
    if (!(k > 0.01)) return;
    const { x, y, z, nx, nz, hw, hh } = w, tx = -nz, tz = nx; // tangente à la façade
    if (main) sound.hear('fire', x, y, z, 0.35 + 0.65 * k);
    const grow = 1 + Math.max(0, Math.min(1, (camD - 120) / 260)) * 0.7, big = main ? 1 : 0.8, rise = 2 * hh * 0.95;
    const H = (rise + 0.5 + 3.9 * k) * big * grow, W = (hw * 2 + 1.0 + 1.5 * k) * grow, y0 = y - hh * 0.95;
    // trois rideaux de langues : contre le mur, devant, et tournées vers la caméra (de profil, le feu garde de l'épaisseur)
    sheets.add(x, y0, z, w.seed, nx, nz, W, H, 0.42, camD > 90 ? 0.5 : 0.12, hw * 1.02, rise, k);
    if (camD < 140) {
      sheets.add(x, y0, z, w.seed + 0.37, nx, nz, W * 0.82, (rise + 0.3 + 2.5 * k) * big, 0.85, 0.5, hw * 0.92, rise, k);
      if (!low) sheets.add(x, y0, z, w.seed + 0.71, nx, nz, W * 0.62, (rise + 0.2 + 1.5 * k) * big, 0.6, 0.9, hw * 0.75, rise, k);
    }
    if (camD < 110) {
      const nf = due(acc, 'f', (main ? 10 : 4) * k * rate, dt);
      for (let i = 0; i < nf; i++) {
        const l = rnd(-1, 1) * (hw + 0.35), up = rnd(0.35, 0.8) * H - hh;
        flame.emit(x + tx * l + nx * rnd(0.5, 0.9), y + up, z + tz * l + nz * rnd(0.5, 0.9),
          nx * rnd(0.2, 0.7) + WIND_X * 0.5, rnd(2.8, 4.6), nz * rnd(0.2, 0.7) + WIND_Z * 0.5,
          rnd(0.35, 0.65), rnd(0.45, 0.95) * (0.5 + 0.5 * k), 0.12, 0.85, 1.6, 0.36, 0.025, TILE_FLAME, -0.6, 0.6); // (flammèches arrachées aux langues)
      }
      // braises : points vifs qui montent en tourbillonnant, puis retombent
      const ne = due(acc, 'e', (main ? 15 : 5) * k * rate, dt);
      for (let i = 0; i < ne; i++) {
        flame.emit(x + tx * rnd(-1, 1) * (hw + 0.5) + nx * 0.8, y + rnd(0, 0.7) * H, z + tz * rnd(-1, 1) * (hw + 0.5) + nz * 0.8,
          nx * rnd(0.2, 1.8) + tx * rnd(-1.2, 1.2) + WIND_X, rnd(2, 5.5), nz * rnd(0.2, 1.8) + tz * rnd(-1.2, 1.2) + WIND_Z,
          rnd(1.3, 2.8), rnd(0.07, 0.15), 0.04, 1, 3.4, 1.15, 0.12, TILE_DROP, rnd(0.3, 2.2), 0.25);
      }
    }
    // fumée : noire quand le feu est fort, plus grise quand il faiblit
    const wide = camD > 150, lit = 1 - night * 0.72, white = Math.min(1, wet * 1.2) * (1 - k * 0.75), grey = 0.05 + (1 - k) * 0.12 + white * 0.5; // (arrosée, elle se charge de vapeur et blanchit)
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
  /** Vapeur blanche qui jaillit quand l'eau touche le feu (devant les flammes : réserve « flammes ») ; elle grossit quand le feu baisse. */
  function hiss(w, dt, k, acc) {
    const s = 1 - k; puff(w, due(acc, 'w', (low ? 5 : 7) * (0.7 + 1.6 * s) * rate, dt), 0.75 + 0.55 * s);
  }
  /** n bouffées de vapeur d'un coup, de taille s (palier franchi, feu qui s'éteint). */
  function puff(w, n, s = 1) {
    const c = 0.97 * (1 - night * 0.55);
    for (let i = 0; i < n; i++) {
      const l = rnd(-1, 1) * (w.hw + 0.4);
      flame.emit(w.x - w.nz * l + w.nx * rnd(0.4, 0.9), w.y + rnd(-0.4, 1.1) * w.hh, w.z + w.nx * l + w.nz * rnd(0.4, 0.9),
        w.nx * rnd(0.3, 1.3) + WIND_X * 0.4, rnd(1.8, 3.6), w.nz * rnd(0.3, 1.3) + WIND_Z * 0.4,
        rnd(1.5, 2.7), rnd(0.6, 1.1) * s, rnd(2.6, 4.2) * s, rnd(0.34, 0.52), c, c, c, TILE_PUFF, -0.05, 0.3);
    }
  }
  /** Vapeur blanche après l'extinction (k décroît de 1 à 0). */
  function steam(x, y, z, dt, k, acc) {
    const n = due(acc, 'v', 4.5 * k * rate, dt);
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
  /** Programmes du feu et de l'eau compilés d'avance, en arrière-plan (dès qu'un incendie naît, loin du joueur) : aucune saccade au premier jet. */
  let warmed = false;
  function prepareFire() {
    const r = ctx.renderer;
    if (warmed || !r?.compileAsync || !ctx.camera) return;
    warmed = true;
    const was = r.getRenderTarget(), post = ctx.env?.post;
    try {
      r.setRenderTarget(post ? post.composer.renderTarget2 : null);
      for (const m of [walls.mesh, sheets.mesh, ...water.meshes, soft.mesh, flame.mesh, hot.mesh]) r.compileAsync(m, ctx.camera, scene).catch(() => {});
    } finally { r.setRenderTarget(was); }
  }
  function glow(x, y, z, size, r, g, b, a) { hot.stat(x, y, z, size, r, g, b, a, TILE_PUFF); }

  // ---------------------------------------------------------------- jets d'eau
  const jets = new Map(); // clé -> { fx, fy, fz, tx, ty, tz, t }
  /** power : 1 lance à main ou canon de cabine, 1,7 canon de la grande échelle. to.nx, to.nz : normale du mur touché (facultatif). */
  function spray(key, from, to, power = 1) {
    let j = jets.get(key);
    if (!from || !to) { if (j) j.cut = true; return; } // (l'eau déjà partie finit son vol)
    if (!Number.isFinite(from.x + from.y + from.z + to.x + to.y + to.z)) return;
    if (!j) { j = { fx: 0, fy: 0, fz: 0, tx: 0, ty: 0, tz: 0, nx: 0, nz: 0, t: 0, a: 0, m: 0, d: 0, r: 0, p: 1, hit: 0, head: 0, tail: 0, cut: false, seed: Math.random(), arc: { T: 1, vx: 0, vy: 0, vz: 0, d: 0 } }; jets.set(key, j); }
    if (j.cut) { j.cut = false; if (j.tail > 0) { j.head = 0; j.tail = 0; } }
    j.fx = from.x; j.fy = from.y; j.fz = from.z; j.tx = to.x; j.ty = to.y; j.tz = to.z; j.t = 0; j.p = power;
    const l = Math.hypot(from.x - to.x, from.z - to.z) || 1, w = Number.isFinite(to.nx);
    j.nx = w ? to.nx : (from.x - to.x) / l; j.nz = w ? to.nz : (from.z - to.z) / l;
  }
  function cutNear(x, y, z, r) {
    for (const j of jets.values()) if ((j.tx - x) ** 2 + (j.ty - y) ** 2 + (j.tz - z) ** 2 < r * r) j.cut = true;
  }
  let jdt = 0;
  /** Un jet (Map.forEach : pas d'itérateur alloué par image) : le ruban, les gouttes arrachées, l'éclatement sur la façade. */
  function stepJet(j, k) {
    j.t += jdt;
    if (j.t > JET_TTL) j.cut = true;
    const A = jetArc(j.fx, j.fy, j.fz, j.tx, j.ty, j.tz, j.arc), T = A.T, p = j.p;
    j.head = Math.min(1, j.head + jdt / T); if (j.cut && (j.tail += jdt / T) >= 1) { jets.delete(k); return; }
    // (un frémissement à la buse : jet sous pression, jamais figé)
    const q = Math.sin(uT.value * 31 + j.seed * 9) * 0.05 + Math.sin(uT.value * 47) * 0.03;
    A.vy += q; A.vx -= A.vz * q * 0.03; A.vz += A.vx * q * 0.03;
    j.hit += ((j.head >= 1 && !j.cut ? 1 : 0) - j.hit) * Math.min(1, jdt * 7);
    water.add(j.fx, j.fy, j.fz, A, j.seed, j.head, j.tail, p, j.tx, j.ty, j.tz, j.nx, j.nz, j.hit);
    const lit = 1 - night * 0.5, r = 0.72 * lit, g = 0.88 * lit, b = 1.05 * lit;
    // gouttes arrachées en route
    if (!j.cut) {
      const n = due(j, 'a', (low ? 9 : 20) * p * rate, jdt);
      for (let i = 0; i < n; i++) {
        const u = rnd(0.25, 0.9) * j.head * T;
        flame.emit(j.fx + A.vx * u, j.fy + (A.vy - 0.5 * GRAV * u) * u, j.fz + A.vz * u, A.vx * 0.75 + rnd(-0.8, 0.8), (A.vy - GRAV * u) * 0.75 + rnd(-0.7, 0.9), A.vz * 0.75 + rnd(-0.8, 0.8), rnd(0.35, 0.75), rnd(0.05, 0.12) * p, 0.05, 0.85, r, g, b, TILE_DROP, GRAV, 0.5);
      }
    }
    if (j.head > 0.2 && !j.cut) sound.hear('water', (j.fx + j.tx) / 2, (j.fy + j.ty) / 2, (j.fz + j.tz) / 2, Math.min(1, 0.5 + 0.3 * p));
    if (j.head < 1 || j.cut) return;
    // impact : gerbe de gouttes qui rebondissent, brume blanche plaquée au mur
    const tx = -j.nz, tz = j.nx, m = due(j, 'm', (low ? 16 : 42) * p * rate, jdt);
    for (let i = 0; i < m; i++) {
      const a = rnd(0, 6.283), v = rnd(1.2, 4.2), s = Math.cos(a) * v, o = rnd(0.4, 2.6);
      flame.emit(j.tx + j.nx * 0.25 + tx * rnd(-0.3, 0.3), j.ty + rnd(-0.3, 0.3), j.tz + j.nz * 0.25 + tz * rnd(-0.3, 0.3), tx * s + j.nx * o, Math.sin(a) * v + 1.1, tz * s + j.nz * o, rnd(0.4, 0.95), rnd(0.07, 0.17) * p, 0.05, 0.9, r, g, b, TILE_DROP, GRAV, 0.3);
    }
    const h = due(j, 'd', (low ? 4 : 9) * p * rate, jdt), wc = 0.96 * lit;
    for (let i = 0; i < h; i++) flame.emit(j.tx + j.nx * rnd(0.2, 0.6) + tx * rnd(-0.5, 0.5), j.ty + rnd(-0.5, 0.5), j.tz + j.nz * rnd(0.2, 0.6) + tz * rnd(-0.5, 0.5), j.nx * rnd(0.4, 1.4) + tx * rnd(-1.2, 1.2), rnd(-0.9, 0.7), j.nz * rnd(0.4, 1.4) + tz * rnd(-1.2, 1.2), rnd(0.55, 1.1), 0.45 * p, rnd(1.3, 2.1) * p, 0.3, wc * 0.93, wc * 0.98, wc * 1.03, TILE_PUFF, 0.7, 1.2);
    // ruissellement : l'eau déborde de l'appui de la fenêtre et tombe dans la rue
    const f = due(j, 'r', (low ? 6 : 16) * p * rate, jdt);
    for (let i = 0; i < f; i++) { const l = rnd(-1, 1); flame.emit(j.tx + tx * l + j.nx * 0.2, j.ty - 0.9 + rnd(-0.2, 0.2), j.tz + tz * l + j.nz * 0.2, j.nx * rnd(0.1, 0.5), rnd(-1.5, 0), j.nz * rnd(0.1, 0.5), rnd(0.7, 1.2), rnd(0.06, 0.13) * p, 0.06, 0.8, r, g, b, TILE_DROP, GRAV, 0.1); }
  }
  const sound = createFireSound(ctx);
  function updateJets(dt) { if (!jets.size) return; jdt = dt; jets.forEach(stepJet); }

  // ---------------------------------------------------------------- objets 3D partagés
  const shared = {};
  const std = (hex, extra) => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.85, metalness: 0, ...extra });
  // chat perché : modèle, pelage et allures dans cat.js (géométries et matériaux partagés, construits au premier chat)
  let cats = null;
  const kit = () => cats || (cats = createCatKit(THREE, { low }));
  /** Construit d'avance le maillage du chat (une fois, ≈ 15 ms), avant la mise en scène. */
  function prepareCat() {
    while (kit().prepare());
    // programme du pelage compilé en arrière-plan dès la création de l'événement (loin du joueur), pour la cible de rendu du jeu
    const r = ctx.renderer;
    if (shared.catWarm || !r?.compileAsync || !ctx.camera) return;
    shared.catWarm = true;
    const cat = kit().make('roux'), was = r.getRenderTarget(), post = ctx.env?.post;
    try {
      r.setRenderTarget(post ? post.composer.renderTarget2 : null);
      r.compileAsync(cat.group, ctx.camera, ctx.scene).catch(() => {}).finally(() => cat.dispose());
    } finally { r.setRenderTarget(was); }
  }
  /** Un chat (robe : voir COATS) : { group, set(allure), step(dt, o), meow(), look(…), dispose() }. Origine sous les pattes, regard vers -Z. */
  function makeCat(coat) { return kit().make(coat); }
  /** Branche basse sous le chat, sur un arbre { x, y, z, scale }, vers l'azimut az ; écorce et feuilles des arbres du monde. */
  function makePerch(tree, az) { const w = ctx.world; return kit().perch(tree, az, w?._veg?.mat, w?._profile?.treeTint); }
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
    fire, scorch, hiss, puff, steam, hood, note, glow, spray, cutNear, prepareCat, prepareFire, makeCat, makePerch, makeTriangle, makeGuitar,
    /** Facteur de nuit 0..1 (fumée plus sombre, lueurs plus fortes). */
    get night() { return night; },
    setNight(k) { night = Math.max(0, Math.min(1, k)); uGain.value = 1 - 0.45 * night; uNight.value = night; },
    get jets() { return jets.size; },
    update(dt) {
      updateJets(dt); sound.update(dt);
      soft.update(dt);
      flame.update(dt);
      hot.update(dt);
      uT.value = (uT.value + dt) % 1000;
      walls.flush(); sheets.flush(); water.flush();
    },
    get stats() { return { soft: soft.count, flame: flame.count, jets: jets.size, windows: sheets.count, walls: walls.count }; },
    dispose() {
      sound.dispose(); soft.dispose(); flame.dispose(); hot.dispose(); walls.dispose(); sheets.dispose(); water.dispose(); tex.dispose(); noise.dispose(); jets.clear(); cats?.dispose();
    },
  };
}
