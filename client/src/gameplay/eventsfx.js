// Événements de la ville — mise en scène (lot A) : flammes, fumée, jets d'eau, notes de musique, lueurs, chat,
// triangle de signalisation, guitare. Aucun lien avec le gameplay : events.js décide, ce module dessine.
//
// Contrat : createEventsFx(ctx) -> {
//   fire(x, y, z, nx, nz, k, dt, camD, acc)  flammes + fumée sortant d'une fenêtre (normale de façade nx, nz ; k = intensité 0..1)
//   steam(x, y, z, dt, k, acc)           fumée blanche résiduelle (feu éteint)
//   hood(x, y, z, dt, acc)               petite fumée de capot (accident)
//   (acc : objet de l'appelant qui garde les restes d'émission d'une image à l'autre — aucune allocation)
//   note(x, y, z)                        une note de musique qui s'envole (concert)
//   glow(x, y, z, size, r, g, b, a)      lueur additive pour CETTE image (à rappeler chaque image)
//   spray(key, from|null, to)            jet d'eau entre deux points (from null : coupe le jet) ; expire sans rappel en 60 s
//   cutNear(x, y, z, r)                  coupe les jets qui visent à moins de r m de ce point
//   makeCat(), makeTriangle(), makeGuitar(), makeWindow()   objets 3D (géométries et matériaux partagés)
//   update(dt)                           simule et téléverse les particules ; stats ; dispose()
// }
// Particules : trois tampons d'instances (fumée, eau, notes ; flammes ; lueurs additives), quads
// orientés vers la caméra dans le vertex shader, atlas canvas 2 × 2 dessiné une fois. Tableaux typés préalloués,
// rien n'est alloué par image ; aucune lumière dynamique (les flammes dépassent 1 : le bloom fait la lueur).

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
      P.rot[i] = Math.random() * 6.283; P.rv[i] = (Math.random() - 0.5) * (tile === TILE_PUFF ? 0.5 : tile === TILE_NOTE ? 0.8 : 0);
      if (tile === TILE_FLAME || tile === TILE_DROP) P.rot[i] = tile === TILE_FLAME ? (Math.random() - 0.5) * 0.35 : 0;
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

export function createEventsFx(ctx) {
  const { THREE, scene } = ctx;
  const low = ctx.quality === 'low', mid = ctx.quality === 'medium';
  const tex = makeAtlas(THREE);
  // fumée / eau / notes : fusion normale ; flammes : fusion normale, couleurs > 1 (lisibles sur une façade claire en plein
  // jour, le bloom fait la lueur) ; lueurs : additive
  const soft = createPool(THREE, scene, tex, low ? 150 : mid ? 260 : 360, false, 'evenements:fumee', 23);
  const flame = createPool(THREE, scene, tex, low ? 60 : mid ? 100 : 140, false, 'evenements:flammes', 24);
  const hot = createPool(THREE, scene, tex, 24, true, 'evenements:lueurs', 25);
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

  /**
   * Feu à une fenêtre : flammes qui lèchent la façade, colonne de fumée qui penche avec le vent (visible à 400 m et plus).
   * camD = distance caméra : au-delà de 260 m, quelques grandes flammes (lisibles au-dessus des toits) au lieu des petites,
   * et la fumée en plus grosses bouffées ; dès 150 m, la colonne grossit et fonce (un filet gris pâle ne se voyait pas).
   */
  function fire(x, y, z, nx, nz, k, dt, camD, acc) {
    if (!(k > 0.01)) return;
    const far = camD > 260, tx = -nz, tz = nx; // tangente à la façade
    if (!far) {
      const nf = due(acc, 'f', (low ? 20 : 40) * k * rate, dt);
      for (let i = 0; i < nf; i++) {
        const l = rnd(-0.8, 0.8), up = rnd(-0.8, 0.5), yel = Math.random() < 0.4;
        flame.emit(x + tx * l + nx * rnd(0.2, 0.5), y + up, z + tz * l + nz * rnd(0.2, 0.5),
          nx * rnd(0.3, 0.9) + tx * rnd(-0.25, 0.25), rnd(2.2, 3.6) * (0.6 + 0.4 * k), nz * rnd(0.3, 0.9) + tz * rnd(-0.25, 0.25),
          rnd(0.6, 1.05), rnd(1.8, 2.6) * (0.55 + 0.6 * k), rnd(0.4, 0.7), 0.95,
          yel ? 1.6 : 1.45, yel ? 0.62 : 0.2, yel ? 0.07 : 0.015, TILE_FLAME, -0.6, 0.8);
      }
    } else {
      // de loin : quelques grandes flammes, peu nombreuses (le détail ne se voit plus, la couleur si)
      const nf = due(acc, 'f', 3 * k, dt);
      for (let i = 0; i < nf; i++) {
        flame.emit(x + nx * 0.6 + tx * rnd(-0.6, 0.6), y + rnd(-0.4, 0.4), z + nz * 0.6 + tz * rnd(-0.6, 0.6),
          nx * 0.5, rnd(2.5, 3.5), nz * 0.5, rnd(0.8, 1.1), rnd(3.5, 4.5) * (0.6 + 0.4 * k), rnd(1.4, 2), 0.95,
          1.6, 0.45, 0.04, TILE_FLAME, -0.6, 0.8);
      }
    }
    // fumée : sombre quand le feu est fort, plus claire (vapeur) quand il faiblit ; de loin, plus grosse et plus dense
    const wide = camD > 150;
    const ns = due(acc, 's', (far ? 3.2 : low ? 3.2 : 5) * (0.45 + 0.55 * k) * (low ? 1 : rate), dt);
    const grey = 0.12 + (1 - k) * 0.45, lit = 1 - night * 0.72;
    for (let i = 0; i < ns; i++) {
      const c = grey * rnd(0.85, 1.15) * lit;
      soft.emit(x + nx * 0.9 + tx * rnd(-0.5, 0.5), y + rnd(1.0, 1.8), z + nz * 0.9 + tz * rnd(-0.5, 0.5),
        nx * rnd(0.5, 1.0) + WIND_X * 0.3, rnd(2.2, 3.2), nz * rnd(0.5, 1.0) + WIND_Z * 0.3,
        far ? rnd(15, 19) : low ? rnd(9, 12) : rnd(12, 16), far ? rnd(3.5, 4.5) : rnd(2.2, 3.0), far ? rnd(20, 26) : wide ? rnd(15, 19) : rnd(11, 15),
        wide ? rnd(0.7, 0.85) : rnd(0.55, 0.75), c, c * 0.97, c * 0.95, TILE_PUFF, -0.05, 0.08);
    }
    // vent : les bouffées en vol dérivent un peu (drag faible, vitesse horizontale initiale portée par WIND_*)
    // lueur : douce le jour, franche la nuit (sprite additif ; le bloom fait le reste) ; la nuit, le bas de la colonne de
    // fumée rougeoie au-dessus des toits (repère lisible de loin, même pour une fenêtre basse)
    const ga = (0.1 + night * 0.4) * k;
    hot.stat(x + nx * 0.9, y + 0.3, z + nz * 0.9, (far ? 14 : 7) * (0.6 + 0.4 * k), 1.6, 0.4, 0.06, ga, TILE_PUFF);
    if (night > 0.3) {
      hot.stat(x + nx * 2.5, y - 2.5, z + nz * 2.5, 16 * k, 1.0, 0.42, 0.12, 0.12 * night * k, TILE_PUFF);
      hot.stat(x + nx * 2 + WIND_X * 2, y + 7, z + nz * 2 + WIND_Z * 2, (wide ? 26 : 18) * k, 1.0, 0.38, 0.1, 0.16 * night * k, TILE_PUFF);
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
      const s = rnd(0.96, 1.04);
      soft.emit(j.fx, j.fy, j.fz, vx * s + rnd(-0.25, 0.25), vy * s + rnd(-0.2, 0.2), vz * s + rnd(-0.25, 0.25), T * rnd(0.97, 1.06), 0.36, 0.95, 0.86, 0.86, 0.93, 1, TILE_DROP, G, 0); // (gouttes un peu grosses : jet lisible en plein jour)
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
    for (const [x, z] of [[-0.08, -0.12], [0.08, -0.12], [-0.08, 0.18], [0.08, 0.18]]) add(S.leg, S.fur, x, 0.09, z);
    const tail = add(S.tail, S.fur, 0, 0.32, 0.26, 0.9, 0, 0);
    g.userData.tail = tail;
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
  /** Fenêtre embrasée (plan émissif, à orienter selon la façade) : un matériau partagé dont l'intensité vacille. */
  function makeWindow() {
    if (!shared.win) {
      const geo = new THREE.PlaneGeometry(1.3, 1.7);
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.0, 0.45, 0.06), toneMapped: false });
      const sootGeo = new THREE.PlaneGeometry(2.4, 3.6); sootGeo.translate(0, 1.0, 0);
      const soot = new THREE.MeshBasicMaterial({ color: '#111', transparent: true, opacity: 0.55, depthWrite: false });
      shared.win = { geo, mat, sootGeo, soot };
    }
    const g = new THREE.Group();
    const sootM = new THREE.Mesh(shared.win.sootGeo, shared.win.soot); sootM.position.z = 0.04; sootM.renderOrder = 2;
    const w = new THREE.Mesh(shared.win.geo, shared.win.mat); w.position.z = 0.06;
    g.add(sootM, w);
    g.name = 'evenement:fenetre';
    g.userData.glass = w;
    return g;
  }

  let flick = 0;
  return {
    fire, steam, hood, note, glow, spray, cutNear, makeCat, makeTriangle, makeGuitar, makeWindow,
    /** Facteur de nuit 0..1 (fumée plus sombre, lueurs plus fortes). */
    setNight(k) { night = Math.max(0, Math.min(1, k)); },
    get jets() { return jets.size; },
    update(dt) {
      updateJets(dt);
      soft.update(dt);
      flame.update(dt);
      hot.update(dt);
      // vacillement de la fenêtre embrasée (matériau partagé)
      if (shared.win) { flick += dt; const f = 0.8 + 0.2 * Math.sin(flick * 13) * Math.sin(flick * 7.3 + 1); shared.win.mat.color.setRGB(2.0 * f, 0.45 * f, 0.06 * f); }
    },
    get stats() { return { soft: soft.count, flame: flame.count, jets: jets.size }; },
    dispose() {
      soft.dispose(); flame.dispose(); hot.dispose(); tex.dispose(); jets.clear();
    },
  };
}
