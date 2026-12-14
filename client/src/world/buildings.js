// Immeubles : un gabarit unitaire (murs + brisis + toit + 2 souches de cheminée) instancié par bâtiment
// (3 vec4 par instance) et, pour les immeubles proches, un second jeu de pièces en vrai volume (balcons filants,
// garde-corps, corniches, stores, lucarnes) instancié sur les mêmes données. Shaders : voir facade.js.
import { baseHeightAt } from '@shared/terrain.js';
import { TILE, tileKeyI, hash2, mulberry32, bucketByTile } from './util.js';
import { VERT_PARS, FRAG_PARS, FRAG_MAIN, FRAG_NORMAL, FRAG_LIGHT, FRAG_GLASS, heOf, layoutOf, streetMin } from './facade.js';

const BASE_INDEX_COUNT = 72; // murs + brisis + toit (les cheminées suivent)
const FACES = [[1, 0], [-1, 0], [0, 1], [0, -1]];

function unitGeometry(THREE) {
  const pos = [], fn = [], part = [], idx = [];
  const quad = (v, n, p) => {
    const b = pos.length / 3;
    for (const q of v) { pos.push(q[0], q[1], q[2]); fn.push(n[0], n[1]); part.push(p); }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  };
  for (let p = 0; p < 3; p++) for (const n of FACES) {
    const t = [n[1], -n[0]], A = [n[0] - t[0], n[1] - t[1]], B = [n[0] + t[0], n[1] + t[1]];
    quad([[A[0], p, A[1]], [B[0], p, B[1]], [B[0], p + 1, B[1]], [A[0], p + 1, A[1]]], n, p);
  }
  for (let c = 0; c < 2; c++) {
    for (const n of FACES) {
      const t = [n[1], -n[0]], A = [n[0] - t[0], n[1] - t[1]], B = [n[0] + t[0], n[1] + t[1]];
      quad([[A[0], 4, A[1]], [B[0], 4, B[1]], [B[0], 5, B[1]], [A[0], 5, A[1]]], n, 3 + c);
    }
    quad([[-1, 5, 1], [1, 5, 1], [1, 5, -1], [-1, 5, -1]], [0, 0], 3 + c);
  }
  const nv = pos.length / 3;
  return {
    position: new THREE.BufferAttribute(new Float32Array(pos), 3),
    aFn: new THREE.BufferAttribute(new Float32Array(fn), 2),
    aPart: new THREE.BufferAttribute(new Float32Array(part), 1),
    aSlot: new THREE.BufferAttribute(new Float32Array(nv), 1),
    aNrm: new THREE.BufferAttribute(new Float32Array(nv * 3), 3),
    index: new THREE.BufferAttribute(new Uint16Array(idx), 1),
    indexCount: idx.length,
  };
}

/** Pièces de détail en volume, exprimées dans le repère de façade (a le long du mur, b vertical, c sortant). */
function detailGeometry(THREE) {
  const pos = [], fn = [], part = [], slot = [], nrm = [], idx = [];
  let face = FACES[0];
  // v : 4 points (a,b,c) ; n : normale (tangente, haut, sortant) ; flip : repère inversé (lucarnes : c vers l'intérieur)
  const quad = (v, n, p, s, flip = false) => {
    const b = pos.length / 3;
    for (const q of v) { pos.push(q[0], q[1], q[2]); fn.push(face[0], face[1]); part.push(p); slot.push(s); nrm.push(n[0], n[1], n[2]); }
    // sens de parcours cohérent avec la normale fournie (matériau double face : la normale suit gl_FrontFacing)
    const ux = v[1][0] - v[0][0], uy = v[1][1] - v[0][1], uz = v[1][2] - v[0][2], wx = v[3][0] - v[0][0], wy = v[3][1] - v[0][1], wz = v[3][2] - v[0][2];
    const d = (uy * wz - uz * wy) * n[0] + (uz * wx - ux * wz) * n[1] + (ux * wy - uy * wx) * n[2];
    if ((d >= 0) !== flip) idx.push(b, b + 1, b + 2, b, b + 2, b + 3); else idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
  };
  for (face of FACES) {
    for (let s = 0; s < 2; s++) {
      // dalle de balcon
      quad([[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], [0, 0, 1], 5, s);
      quad([[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]], [0, 1, 0], 5, s);
      quad([[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], [0, -1, 0], 5, s);
      quad([[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], [-1, 0, 0], 5, s);
      quad([[1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0]], [1, 0, 0], 5, s);
      // garde-corps : face + 2 retours
      quad([[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], [0, 0, 1], 6, s);
      quad([[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], [-1, 0, 0], 6, s);
      quad([[1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0]], [1, 0, 0], 6, s);
    }
    // corniche : sous-face en biais (modillons), bandeau de face, dessus
    quad([[0, 0, 0.1], [1, 0, 0.1], [1, 0.55, 1], [0, 0.55, 1]], [0, -0.85, 0.5], 7, 0);
    quad([[0, 0.55, 1], [1, 0.55, 1], [1, 1, 1], [0, 1, 1]], [0, 0, 1], 7, 0);
    quad([[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]], [0, 1, 0], 7, 0);
    // store banne : toile en pente + lambrequin
    quad([[0, 1, 0], [1, 1, 0], [1, 0, 1], [0, 0, 1]], [0, 0.88, 0.47], 8, 0);
    quad([[0, -0.36, 1], [1, -0.36, 1], [1, 0, 1], [0, 0, 1]], [0, 0, 1], 8, 0);
    // lucarnes (c = profondeur vers l'intérieur)
    for (let k = 0; k < 12; k++) {
      quad([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], [0, 0, 1], 9, k, true);
      quad([[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], [-1, 0, 0], 9, k, true);
      quad([[1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0]], [1, 0, 0], 9, k, true);
      quad([[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]], [0, 1, 0], 9, k, true);
    }
  }
  return {
    position: new THREE.BufferAttribute(new Float32Array(pos), 3),
    aFn: new THREE.BufferAttribute(new Float32Array(fn), 2),
    aPart: new THREE.BufferAttribute(new Float32Array(part), 1),
    aSlot: new THREE.BufferAttribute(new Float32Array(slot), 1),
    aNrm: new THREE.BufferAttribute(new Float32Array(nrm), 3),
    index: new THREE.BufferAttribute(new Uint16Array(idx), 1),
  };
}

export function createBuildingMaterial(THREE, uniforms, Q, doubleSide, hgt) {
  const lod = `\n#define MZ_LOD0 ${Q.detailLod[0].toFixed(1)}\n#define MZ_LOD1 ${Q.detailLod[1].toFixed(1)}\n` + (Q.relief ? '#define MZ_RELIEF\n' : '');
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, side: doubleSide ? THREE.DoubleSide : THREE.FrontSide });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = uniforms.uNight; sh.uniforms.uSky = uniforms.uSky;
    sh.uniforms.uSunDir = uniforms.uSunDir; sh.uniforms.uSunK = uniforms.uSunK;
    sh.uniforms.uHgt = hgt.uHgt; sh.uniforms.uHgtR = hgt.uHgtR;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + lod + VERT_PARS)
      .replace('#include <beginnormal_vertex>', 'mzBuilding();\nvec3 objectNormal = bN;')
      .replace('#include <begin_vertex>', 'vec3 transformed = bP;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + lod + FRAG_PARS)
      .replace('#include <map_fragment>', FRAG_MAIN)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = fRough;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += fEmis;')
      .replace('#include <normal_fragment_maps>', FRAG_NORMAL)
      .replace('#include <lights_fragment_end>', FRAG_LIGHT)
      .replace('#include <opaque_fragment>', FRAG_GLASS);
  };
  mat.customProgramCacheKey = () => 'mz-building-' + (doubleSide ? 'd' : 's') + lod;
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + lod + VERT_PARS)
      .replace('#include <begin_vertex>', 'mzBuilding();\nvec3 transformed = bP;');
  };
  depth.customProgramCacheKey = () => 'mz-building-depth' + lod;
  return { mat, depth };
}

// ---------- test de recouvrement de rectangles orientés (SAT)
function obbOverlap(a, b) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const axes = [[a.c, -a.s], [a.s, a.c], [b.c, -b.s], [b.s, b.c]];
  for (const [ux, uz] of axes) {
    const ra = a.hw * Math.abs(a.c * ux - a.s * uz) + a.hd * Math.abs(a.s * ux + a.c * uz);
    const rb = b.hw * Math.abs(b.c * ux - b.s * uz) + b.hd * Math.abs(b.s * ux + b.c * uz);
    if (Math.abs(dx * ux + dz * uz) > ra + rb) return false;
  }
  return true;
}

// Rognage des bâtiments réels sur la voirie (sort) : marge au-delà de la demi-largeur de la chaussée.
//  - rues carrossables : 0,7 m ;
//  - rues piétonnes (largeur OSM ≈ façade à façade) : 0,3 m si larges, 0,1 m si étroites (demi-largeur ≤ 3,5 m) : la
//    façade est ramenée au ras de la rue (on longe le mur sans l'accrocher) ; le rognage ne recule que le côté fautif
//    (trimToRoadway), l'îlot du centre ancien n'est donc pas réduit tout autour ;
//  - passages couverts (covered) : ils passent SOUS les immeubles, jamais de rognage.
export const ROAD_PAD = 0.7, PED_PAD_WIDE = 0.3, PED_PAD_NARROW = 0.1, PED_NARROW_HW = 3.5;
/** Le point est-il sur une chaussée (carrossable ou piétonne) au sol, marges de rognage comprises ? */
export function onRoadway(net, x, z) {
  const r = net.roadAtPad(x, z, ROAD_PAD, false, 0);
  if (!r) return false;                                   // cas courant : aucune voie à moins de 0,7 m
  if (!r._ped) return true;
  if (net.roadAtPad(x, z, ROAD_PAD, true, 0)) return true; // une chaussée carrossable passe aussi là
  if (r.covered) return false;
  const p = net.roadAtPad(x, z, PED_PAD_WIDE, false, 0);
  if (!p) return false;
  if (p.covered) return false;
  return p._hw > PED_NARROW_HW || !!net.roadAtPad(x, z, PED_PAD_NARROW, false, 0);
}

/**
 * Rognage d'un rectangle de bâtiment réel (centre x, z ; w le long de l'axe local X (c, −s), d le long de (s, c)) qui
 * mord sur la voirie (onRoadway) : on recule le seul côté qui déborde, par pas, au lieu de réduire tout le bâtiment
 * autour de son centre (ce qui ouvrait des cours vides du côté opposé et écartait les grands îlots).
 * Retourne { x, z, w, d, cut } (cut = nombre de reculs) ou null si le reste est trop étroit (< TRIM_MIN).
 */
export const TRIM_MIN = 3;
export function trimToRoadway(net, x, z, w, d, c, s, bad = (px, pz) => onRoadway(net, px, pz)) {
  let cut = 0;
  for (let it = 0; it < 24; it++) {
    const hw = w / 2, hd = d / 2, nx = Math.max(2, Math.ceil(w / 3)), nz = Math.max(2, Math.ceil(d / 3));
    const at = (lx, lz) => bad(x + lx * c + lz * s, z - lx * s + lz * c);
    // mauvais échantillons par côté (coins comptés des deux côtés) : 0 = −X, 1 = +X, 2 = −Z, 3 = +Z
    const k4 = [0, 0, 0, 0];
    for (let k = 0; k <= nx; k++) {
      const lx = -hw + (w * k) / nx, e = k === 0 ? 0 : k === nx ? 1 : -1;
      if (at(lx, -hd)) { k4[2]++; if (e >= 0) k4[e]++; }
      if (at(lx, hd)) { k4[3]++; if (e >= 0) k4[e]++; }
    }
    for (let k = 1; k < nz; k++) { const lz = -hd + (d * k) / nz; if (at(-hw, lz)) k4[0]++; if (at(hw, lz)) k4[1]++; }
    let m = 0; for (let j = 1; j < 4; j++) if (k4[j] > k4[m] || (k4[j] === k4[m] && (j < 2 ? w : d) > (m < 2 ? w : d))) m = j;
    if (!k4[m]) {
      if (!at(0, 0)) return { x, z, w, d, cut };
      // seul le centre est sur la voie (passage étroit qui traverse) : on n'en garde pas une coque évidée
      return null;
    }
    // recul du côté m : pas proportionnel à la dimension, au moins 0,6 m
    const along = m < 2, dim = along ? w : d, step = Math.max(0.6, dim * 0.08), sg = m % 2 ? 1 : -1;
    if (dim - step < TRIM_MIN) return null;
    if (along) { w -= step; x -= sg * (step / 2) * c; z += sg * (step / 2) * s; }
    else { d -= step; x -= sg * (step / 2) * s; z -= sg * (step / 2) * c; }
    cut++;
  }
  return null;
}

/** Génère des immeubles le long des rues quand buildings.json est absent. Retourne un tableau plat [cx,cz,w,d,rotDeg,h]. */
function proceduralBuildings(ctx, net, masks) {
  const { LANDMARKS, BOUNDS } = ctx;
  const out = [], rnd = mulberry32(20261111);
  const grid = new Map(), GC = 40;
  const gk = (x, z) => (Math.floor(x / GC) + 1024) * 2048 + (Math.floor(z / GC) + 1024);
  const o = { _k: 0 };
  const blocked = (x, z, pad) => net.edgeDistance(x, z, true) < pad || masks.nearWater(x, z, 4) || masks.isPark(x, z);
  const tryAdd = (x, z, w, d, rot, h) => {
    if (x < BOUNDS.minX - 80 || x > BOUNDS.maxX + 80 || z < BOUNDS.minZ - 80 || z > BOUNDS.maxZ + 80) return false;
    for (const l of LANDMARKS) if (Math.hypot(x - l.x, z - l.z) < l.radius + Math.max(w, d) * 0.6) return false;
    const c = Math.cos(rot), s = Math.sin(rot), hw = w / 2, hd = d / 2;
    for (const [lx, lz] of [[0, 0], [-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd], [0, -hd], [0, hd], [-hw, 0], [hw, 0]]) {
      if (blocked(x + lx * c + lz * s, z - lx * s + lz * c, 1.6)) return false;
    }
    const box = { x, z, hw: hw - 0.4, hd: hd - 0.4, c, s };
    const r = Math.hypot(hw, hd);
    const x0 = Math.floor((x - r) / GC), x1 = Math.floor((x + r) / GC), z0 = Math.floor((z - r) / GC), z1 = Math.floor((z + r) / GC);
    for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) { const a = grid.get((ix + 1024) * 2048 + iz + 1024); if (a) for (const b of a) if (obbOverlap(box, b)) return false; }
    for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) { const k = (ix + 1024) * 2048 + iz + 1024; let a = grid.get(k); if (!a) grid.set(k, (a = [])); a.push(box); }
    out.push(x, z, w, d, (rot * 180) / Math.PI, h);
    return true;
  };
  // grandes artères d'abord (elles imposent l'alignement)
  const order = [...net.roads].filter((r) => !r._ped || r.width > 3).sort((a, b) => b.width - a.width);
  for (const r of order) {
    const big = r.kind === 'avenue' || r.kind === 'boulevard';
    for (const sg of [1, -1]) {
      let s = 2 + rnd() * 3;
      while (s < r._len - 6) {
        const w = 11 + rnd() * 13, d = 11 + rnd() * 5, h = (big ? 21 : 16) + rnd() * 6;
        const off = r._hw + r._sw + 1.0 + d / 2;
        net.pointAt(r, s + w / 2, sg * off, o);
        // rot : X local le long de la rue
        const rot = Math.atan2(-o.dz, o.dx);
        if (tryAdd(o.x, o.z, w, d, rot, h)) s += w + 0.05; else s += 3;
      }
    }
  }
  return out;
}

/**
 * Tissu urbain de remplissage au-delà de l'emprise des données (horizon). Tableau plat [cx,cz,w,d,rotDeg,h].
 *  - il commence à FILL_MARGIN de l'emprise (les données de bâtiments s'arrêtent à BOUNDS) : pas de bande vide ;
 *  - 1) des immeubles alignés sur les rues qui sortent de l'emprise (coupées à BOUNDS + 100), comme proceduralBuildings ;
 *  - 2) un ourlet de FILL_RING m : rangées parallèles au bord, séparées par des allées, interrompues dans le
 *       prolongement de chaque rue qui arrive au bord (la rue ne bute pas sur un mur) ;
 *  - 3) profil filler: true (Paris) seulement : au-delà de l'ourlet, une grille d'îlots jusqu'au bord du masque.
 *  Jamais sur une chaussée ni son trottoir, l'eau, un parc ou un espace vert, ni sur un bâtiment réel débordant.
 * src / nData : bâtiments réels (pour ne pas chevaucher ceux qui débordent de l'emprise).
 * opts.grid : grille d'îlots lointaine (défaut profile.filler).
 */
export const FILL_MARGIN = 4, FILL_ROAD_CLEAR = 3.5, FILL_OUTER = 110, FILL_RING = 90;
export function fillerBuildings(ctx, masks, net, src = [], nData = 0, profile = {}, opts = {}) {
  const { BOUNDS } = ctx;
  const out = [], rnd = mulberry32(99173);
  const grid3 = opts.grid ?? !!profile.filler;
  const ang = ((profile.fillerAngle ?? -24) * Math.PI) / 180, ca = Math.cos(ang), sa = Math.sin(ang);
  const cx = (BOUNDS.minX + BOUNDS.maxX) / 2, cz = (BOUNDS.minZ + BOUNDS.maxZ) / 2;
  const X0 = BOUNDS.minX - FILL_MARGIN, X1 = BOUNDS.maxX + FILL_MARGIN, Z0 = BOUNDS.minZ - FILL_MARGIN, Z1 = BOUNDS.maxZ + FILL_MARGIN;
  const outData = (x, z) => x < X0 || x > X1 || z < Z0 || z > Z1;
  const RG = FILL_MARGIN + FILL_RING;
  const outRing = (x, z) => x < BOUNDS.minX - RG || x > BOUNDS.maxX + RG || z < BOUNDS.minZ - RG || z > BOUNDS.maxZ + RG;
  // dans le masque du sol, en retrait de mm (l'anneau extérieur, à peine visible sous la brume, est laissé vide : budget constant)
  const inMask = (x, z, mm = 30) => x > masks.x0 + mm && x < masks.x0 + masks.sizeX - mm && z > masks.z0 + mm && z < masks.z0 + masks.sizeZ - mm;
  // espaces verts : parcs, pelouses, bois, terrains de sport. Masque 'classes' (Toulouse) : sa classe « hors données »
  // (jardins) compte comme verte pour isPark mais c'est justement là que va le tissu bas : on n'écarte que les vrais verts.
  const GREEN = [1, 4, 7]; // C_GRASS, C_FOREST, C_PITCH (masks.js)
  const green = masks.mode === 'classes' && masks.classAt ? (x, z) => GREEN.includes(masks.classAt(x, z)) : masks.isPark ? (x, z) => masks.isPark(x, z) : () => false;
  // faubourgs lointains (profil avec centre / faubourg, ex. Toulouse) : tissu bas ; sinon immeubles de ville
  const fb = profile.faubourg, low = (x, z) => !!fb && Math.hypot(x - fb.x, z - fb.z) > fb.r * 1.5;
  const height = (x, z, big) => (low(x, z) ? 6 + rnd() * 5 : (big ? 21 : 15) + rnd() * 7);
  // hash spatial (cases de 40 m) des boîtes posées et des bâtiments réels proches du bord
  const GC = 40, grid = new Map();
  const cells = (b, fn) => {
    const r = Math.hypot(b.hw, b.hd);
    for (let ix = Math.floor((b.x - r) / GC), x1 = Math.floor((b.x + r) / GC); ix <= x1; ix++) for (let iz = Math.floor((b.z - r) / GC), z1 = Math.floor((b.z + r) / GC); iz <= z1; iz++) fn((ix + 4096) * 8192 + iz + 4096);
  };
  const addBox = (b) => cells(b, (k) => { let a = grid.get(k); if (!a) grid.set(k, (a = [])); a.push(b); });
  const overlaps = (b) => { let hit = false; cells(b, (k) => { if (hit) return; const a = grid.get(k); if (a) for (const o of a) if (obbOverlap(b, o)) { hit = true; return; } }); return hit; };
  for (let i = 0; i < nData; i++) {
    const o = i * 6, x = src[o], z = src[o + 1];
    if (x > BOUNDS.minX + 80 && x < BOUNDS.maxX - 80 && z > BOUNDS.minZ + 80 && z < BOUNDS.maxZ - 80) continue;
    const rot = (src[o + 4] * Math.PI) / 180;
    addBox({ x, z, hw: src[o + 2] / 2, hd: src[o + 3] / 2, c: Math.cos(rot), s: Math.sin(rot) });
  }
  const P9 = [[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]];
  /** Bloc (centre, w le long de l'axe local X tourné de rot) libre : hors emprise, dans le masque, hors voirie, eau, verts, sans chevauchement. */
  const tryAdd = (x, z, w, d, rot, h, waterPad) => {
    const c = Math.cos(rot), s = Math.sin(rot), hw = w / 2, hd = d / 2;
    for (const [u, v] of P9) {
      const px = x + u * hw * c + v * hd * s, pz = z - u * hw * s + v * hd * c;
      if (!outData(px, pz) || !inMask(px, pz)) return false;
    }
    // voirie et espaces verts : échantillons tous les ~6 m sur le pourtour et au centre
    const nx = Math.max(2, Math.ceil(w / 6)), nz = Math.max(2, Math.ceil(d / 6));
    const clear = (lx, lz) => { const px = x + lx * c + lz * s, pz = z - lx * s + lz * c; return net.edgeDistance(px, pz, true) >= FILL_ROAD_CLEAR && !green(px, pz); };
    if (!clear(0, 0)) return false;
    for (let k = 0; k <= nx; k++) { const lx = -hw + (w * k) / nx; if (!clear(lx, -hd) || !clear(lx, hd)) return false; }
    for (let k = 1; k < nz; k++) { const lz = -hd + (d * k) / nz; if (!clear(-hw, lz) || !clear(hw, lz)) return false; }
    if (masks.nearWater(x, z, waterPad)) return false;
    const box = { x, z, hw: hw - 0.3, hd: hd - 0.3, c, s };
    if (overlaps(box)) return false;
    addBox(box);
    out.push(x, z, w, d, (rot * 180) / Math.PI, h);
    return true;
  };
  // 1) le long des rues qui sortent de l'emprise (orientées sur la rue), grandes artères d'abord
  const o = { _k: 0 };
  const roads = (net?.roads || []).filter((r) => (!r._ped || r.width > 3) && r.points?.some((q) => outData(q[0], q[1]))).sort((a, b) => b.width - a.width);
  for (const r of roads) {
    const big = r.kind === 'avenue' || r.kind === 'boulevard';
    const side = r._hw + Math.max(r._sw || 0, 2.5) + 1.2;
    for (const sg of [1, -1]) {
      o._k = 0;
      let s = 1 + rnd() * 3;
      while (s < r._len - 4) {
        net.pointAt(r, s, 0, o);
        if (!outData(o.x, o.z)) { s += 6; continue; }
        const w = 12 + rnd() * 12, d = 14 + rnd() * 8;
        net.pointAt(r, s + w / 2, sg * (side + d / 2), o);
        const rot = Math.atan2(-o.dz, o.dx);
        if (tryAdd(o.x, o.z, w, d, rot, height(o.x, o.z, big), 4)) s += w + 0.3; else s += 3;
      }
    }
  }
  // 2) ourlet : rangées parallèles à chaque côté de l'emprise. Repère d'un côté : t le long du bord, n vers l'extérieur
  //    (0 = BOUNDS). Couloirs laissés libres dans le prolongement des rues qui arrivent au bord (ou s'y arrêtent).
  const SIDES = [
    { t: (x, z) => x, n: (x, z) => BOUNDS.minZ - z, dt: (dx, dz) => dx, dn: (dx, dz) => -dz, at: (t, n) => [t, BOUNDS.minZ - n], rot: 0, t0: BOUNDS.minX, t1: BOUNDS.maxX },
    { t: (x, z) => x, n: (x, z) => z - BOUNDS.maxZ, dt: (dx, dz) => dx, dn: (dx, dz) => dz, at: (t, n) => [t, BOUNDS.maxZ + n], rot: 0, t0: BOUNDS.minX, t1: BOUNDS.maxX },
    { t: (x, z) => z, n: (x, z) => BOUNDS.minX - x, dt: (dx, dz) => dz, dn: (dx, dz) => -dx, at: (t, n) => [BOUNDS.minX - n, t], rot: -Math.PI / 2, t0: BOUNDS.minZ, t1: BOUNDS.maxZ },
    { t: (x, z) => z, n: (x, z) => x - BOUNDS.maxX, dt: (dx, dz) => dz, dn: (dx, dz) => dx, at: (t, n) => [BOUNDS.maxX + n, t], rot: -Math.PI / 2, t0: BOUNDS.minZ, t1: BOUNDS.maxZ },
  ];
  for (const S of SIDES) S.cor = [];
  for (const r of net?.roads || []) {
    const P = r.points; if (!P || P.length < 2) continue;
    for (const [e, f] of [[P[0], P[1]], [P[P.length - 1], P[P.length - 2]]]) {
      const L = Math.hypot(e[0] - f[0], e[1] - f[1]); if (L < 0.5) continue;
      const dx = (e[0] - f[0]) / L, dz = (e[1] - f[1]) / L;
      for (const S of SIDES) {
        const n0 = S.n(e[0], e[1]), dn = S.dn(dx, dz);
        if (n0 < -3 || dn < 0.25) continue; // bout de rue loin du bord, ou rue qui longe le bord
        // couloir : t(n) = t0 + k (n − n0) ± hw ; demi-largeur = chaussée + trottoir + 0,5 m, élargie selon le biais
        S.cor.push({ n0, t0: S.t(e[0], e[1]), k: S.dt(dx, dz) / dn, hw: ((r._hw || r.width / 2 || 3) + Math.max(r._sw || 0, 1) + 0.5) / dn });
      }
    }
  }
  /** Le rectangle [ta, tb] × [na, nb] (repère du côté S) coupe-t-il un couloir de rue ? */
  const inCorridor = (S, ta, tb, na, nb) => {
    for (const q of S.cor) {
      if (nb < q.n0) continue;
      const u = Math.max(na, q.n0), c0 = q.t0 + q.k * (u - q.n0), c1 = q.t0 + q.k * (nb - q.n0);
      if (Math.max(c0, c1) + q.hw > ta && Math.min(c0, c1) - q.hw < tb) return true;
    }
    return false;
  };
  if (FILL_RING > 0) {
    const ROW = 20, LANE = 9; // profondeur d'une rangée, allée entre rangées
    for (const S of SIDES) {
      for (let na = FILL_MARGIN + 0.5; na + 8 <= RG; na += ROW + LANE) {
        let t = S.t0 - RG + rnd() * 6;
        while (t < S.t1 + RG) {
          const [px, pz] = S.at(t, na + ROW / 2), lo = low(px, pz);
          // tissu bas (faubourg) : pavillons espacés ; sinon immeubles mitoyens
          const w = lo ? 10 + rnd() * 7 : 14 + rnd() * 12, d = lo ? 9 + rnd() * 5 : 14 + rnd() * 6, gap = lo ? 3 + rnd() * 6 : 0.3;
          const nb = na + d, ta = t, tb = t + w;
          if (inCorridor(S, ta - 0.5, tb + 0.5, na, nb)) { t += 4; continue; }
          const [x, z] = S.at(t + w / 2, na + d / 2);
          if (tryAdd(x, z, w, d, S.rot, height(x, z, false), 4)) t += w + gap; else t += 4;
        }
      }
    }
  }
  // 3) grille d'îlots (3 immeubles par îlot) au-delà de l'ourlet, jusqu'au bord du masque
  if (grid3) {
    const BW = 78, BD = 46, GAP = 13;
    const R = Math.hypot(masks.sizeX, masks.sizeZ) / 2 + BW;
    for (let u = -R; u < R; u += BW + GAP) for (let v = -R; v < R; v += BD + GAP) {
      const bx = cx + u * ca + v * sa, bz = cz - u * sa + v * ca;
      if (!inMask(bx, bz, FILL_OUTER) || !outRing(bx, bz)) continue;
      if (rnd() < 0.08) continue; // quelques vides (squares, cours)
      const n = 3, h0 = height(bx, bz, false);
      for (let i = 0; i < n; i++) {
        const lu = u + (i + 0.5 - n / 2) * (BW / n), w = BW / n, x = cx + lu * ca + v * sa, z = cz - lu * sa + v * ca;
        tryAdd(x, z, w, BD, ang, h0 + rnd() * 5 * (low(x, z) ? 0.3 : 1), 30);
      }
    }
  }
  return out;
}

/**
 * Immeubles de la ville, diffusés par tuile.
 *  - Au démarrage : seulement des index en tableaux typés sur le tableau plat des bâtiments (rangement par tuile,
 *    grille d'occupation pour inBuilding) — coût linéaire, quelques dizaines de ms pour 300 000 bâtiments.
 *  - À la demande : chaque tuile trie ses bâtiments (rognage sur les chaussées, monuments, eau), choisit style et
 *    toit (profil de la ville + méta), détecte les murs mitoyens et remplit ses tampons d'instances.
 */
/** Hauteur ajoutée au-dessus de l'égout par le toit des styles ≥ 5 (voir mzRoofT dans facade.js). */
export function roofRise(rt, w, d) {
  const m = Math.min(w, d) * 0.5;
  if (rt === 3) return 0.37;
  return rt === 4 ? Math.min(2.5, Math.max(0.3, m * 0.12)) : Math.min(3.4, Math.max(0.45, m * 0.34));
}

/**
 * Assise d'un bâtiment sur le relief. Le sol est échantillonné sur toute l'emprise (pas d'au plus 5 m, 3 à 17
 * points par côté) en plus du centre c. Sur une pente, enfouissement amont (hi − base) et socle aval (base − lo)
 * se partagent le dénivelé de l'emprise : on ne peut réduire l'un qu'en allongeant l'autre.
 *  - base : niveau de la grille d'étages (0 = base, rdc = entablement…) = sol au centre (assise d'avant le relief),
 *    descendu jusqu'à lo + FOOT_PLINTH si le centre domine le point bas de plus (socle aval moindre, l'amont restant
 *    dans les tolérances ci-dessous et le pied des faces à ouvertures enterré d'au plus FOOT_LOWER), relevé seulement si le point le plus HAUT de l'emprise le dépasse de plus de tol :
 *    base = max(min(c, lo + FOOT_PLINTH), hi − tol), au plus hi. Seul le pied des faces À OUVERTURES (bits de open ; pas
 *    ≤ 0,5 m) est borné par tol : sous les pignons mitoyens et à l'intérieur de l'emprise (aucun niveau de rue), le sol peut
 *    monter jusqu'à tolAll (≥ tol) au-dessus de la base. Le shader de façade traite les deux côtés de la même façon : chaque travée a son niveau de rue du
 *    trottoir à la première ligne de la grille assez haute (streetTop dans facade.js) — étages bas sous la base côté
 *    aval —, sans socle aveugle ni façade coupée par le sol. tol (footTol) borne l'enfouissement amont : FOOT_UP
 *    (2,4 m), moins pour les petits bâtiments dont il doit laisser au moins FOOT_KEEP (2,6 m) hors du sol (au moins
 *    FOOT_TOL) ; hors maisons (styles ≤ 5,5), au plus rdc − streetMin − FOOT_MARGIN : le niveau de rue amont se raccourcit alors
 *    sans jamais sauter d'un étage (pas de devanture sur deux niveaux ni d'étage effacé pour 30 cm de pente) ;
 *  - plinthMax : le relèvement ne porte jamais le socle aval au-delà de plinthMax (infini par défaut, voir footPlinth) ;
 *  - bottom : bas des murs = point le plus bas de l'emprise (ou centre) − 1 m (aucun vide sous le socle) ;
 *  - sloped : le sol varie de plus de 0,1 m sur l'emprise (le shader de façade ne lit le relief que dans ce cas) ;
 *  - g : sol aux 4 coins (−,−) (+,−) (+,+) (−,+) du repère local, relatif à base (audits).
 * H(x, z) : relief ; (c, s) : rotation (X local = (c, −s)). Écrit dans out et le retourne.
 */
export const FOOT_TOL = 0.6, FOOT_UP = 2.4, FOOT_KEEP = 2.6, FOOT_MARGIN = 0.07, FOOT_PLINTH = 1.9, FOOT_LOWER = 2.0;
/** Enfouissement amont toléré selon la hauteur de façade he (égout, voir heOf dans facade.js) et le style. */
export function footTol(he, styleRaw = 0) {
  const t = Math.min(FOOT_UP, Math.max(FOOT_TOL, he - FOOT_KEEP));
  // marge : le shader lit le sol en 3 points par travée (une crête entre deux points lui échappe) ; la texture de relief est
  // exacte (demi-flottant + reste), la marge couvre encore l'arrondi d'un demi-flottant seul (6 cm sous 128 m) pour les audits
  return styleRaw > 5.5 ? t : Math.max(FOOT_TOL, Math.min(t, layoutOf(he, styleRaw).rdc - streetMin(styleRaw) - FOOT_MARGIN));
}
/** Enfouissement toléré là où il n'y a pas de niveau de rue (pignons mitoyens, intérieur de l'emprise) : celui des maisons (≥ footTol). */
export const footTolBlind = (he) => Math.min(FOOT_UP, Math.max(FOOT_TOL, he - FOOT_KEEP));
/** Socle aval maximal créé par le relèvement de la base : plus de plafond (la façade descend avec le trottoir, à Paris comme à Toulouse). */
export const footPlinth = () => Infinity;
export function footing(H, x, z, w, d, c, s, out = { base: 0, bottom: 0, hi: 0, lo: 0, hiO: 0, sloped: false, g: [0, 0, 0, 0] }, tol = FOOT_TOL, plinthMax = Infinity, open = 15, tolAll = tol) {
  const hw = w / 2, hd = d / 2, na = Math.max(2, Math.min(16, Math.ceil(w / 5))), nb = Math.max(2, Math.min(16, Math.ceil(d / 5)));
  const gc = H(x, z);
  let hi = gc, lo = gc;
  for (let a = 0; a <= na; a++) for (let b = 0; b <= nb; b++) {
    const lx = -hw + (w * a) / na, lz = -hd + (d * b) / nb, g = H(x + lx * c + lz * s, z - lx * s + lz * c);
    if (g > hi) hi = g; if (g < lo) lo = g;
    if ((a === 0 || a === na) && (b === 0 || b === nb)) out.g[a ? (b ? 2 : 1) : (b ? 3 : 0)] = g;
  }
  // sol le plus haut au pied des faces à ouvertures (pas ≤ 0,5 m, coins compris) : lui seul borne le niveau de rue amont
  tolAll = Math.max(tol, tolAll);
  let hiO = hi;
  if (tolAll > tol || (open & 15) !== 15) {
    hiO = -Infinity;
    for (let f = 0; f < 4; f++) {
      if (!(open & (1 << f))) continue;
      const [nx, nz] = FACES[f], tx = nz, tz = -nx, half = Math.abs(nx) * hw + Math.abs(nz) * hd, L2 = Math.abs(tx) * hw + Math.abs(tz) * hd, m = Math.max(2, Math.ceil(4 * L2));
      for (let k = 0; k <= m; k++) { const t = -L2 + (2 * L2 * k) / m, lx = nx * half + tx * t, lz = nz * half + tz * t, g = H(x + lx * c + lz * s, z - lx * s + lz * c); if (g > hiO) hiO = g; }
    }
    if (hiO > hi) hi = hiO;
  }
  // sous le centre : jusqu'à lo + FOOT_PLINTH, sans enterrer le pied des faces à ouvertures de plus de FOOT_LOWER
  const low = Math.min(gc, Math.max(lo + FOOT_PLINTH, hiO - FOOT_LOWER));
  const base = Math.min(hi, Math.max(low, Math.min(Math.max(hiO - tol, hi - tolAll), lo + plinthMax)));
  for (let k = 0; k < 4; k++) out.g[k] -= base;
  out.base = base; out.bottom = lo - 1; out.hi = hi; out.lo = lo; out.hiO = hiO; out.sloped = hi - lo > 0.1;
  return out;
}

export function createBuildings(ctx, net, masks, Q, uniforms, river, profile) {
  const { THREE, scene, LANDMARKS, worldData } = ctx;
  // ---------- source : données réelles, sinon génération le long des rues (petites villes), + remplissage hors emprise
  let src = worldData.buildings;
  const procedural = !src || !src.length;
  if (procedural) src = net.roads.length < 6000 ? proceduralBuildings(ctx, net, masks) : [];
  const nData = Math.floor(src.length / 6);
  // remplissage hors emprise ; ?filler=0 pour le couper, ?filler=1 pour forcer la grille lointaine (contrôle visuel)
  //  ourlet et rues sortantes partout ; grille lointaine si profile.filler (ou ?filler=1)
  const fParam = ctx.params?.get?.('filler'), fillOn = fParam !== '0';
  const fill = fillOn && worldData.meta?.source !== 'sample' ? fillerBuildings(ctx, masks, net, src, nData, profile, { grid: fParam === '1' || !!profile.filler }) : [];
  const n = nData + Math.floor(fill.length / 6);
  const RAW = new Float32Array(n * 6);
  RAW.set(src.length % 6 ? src.slice(0, nData * 6) : src, 0); RAW.set(fill, nData * 6);
  // ---------- méta (nature, murs, toit, niveaux) : binaire aligné (grandes villes) ou table byIndex (Paris)
  const legend = worldData.buildingsMeta || null, metaBin = worldData.buildingsMetaBin || null;
  const stride = legend?.stride | 0, fields = legend?.fields || [];
  const fK = fields.indexOf('kind'), fW = fields.indexOf('wall'), fR = fields.indexOf('roof'), fL = fields.indexOf('levels');
  const kinds = legend?.kinds || [], walls = legend?.walls || [], roofs = legend?.roofs || legend?.roofShapes || [];
  const byIndex = legend?.byIndex || null;
  const metaOf = (i, out) => {
    out.kind = ''; out.wall = ''; out.roof = ''; out.levels = 0;
    if (i >= nData) return out;
    if (metaBin && stride > 0 && (i + 1) * stride <= metaBin.length) {
      const o = i * stride;
      if (fK >= 0) out.kind = kinds[metaBin[o + fK]] || ''; if (fW >= 0) out.wall = walls[metaBin[o + fW]] || '';
      if (fR >= 0) out.roof = roofs[metaBin[o + fR]] || ''; if (fL >= 0) out.levels = metaBin[o + fL];
    } else if (byIndex) { const m = byIndex[i]; if (m) { out.kind = kinds[m[0]] || ''; out.levels = m[1] | 0; out.roof = roofs[m[2]] || ''; } }
    return out;
  };
  // ---------- index globaux typés
  const COS = new Float32Array(n), SIN = new Float32Array(n), SC = new Float32Array(n).fill(1), ST = new Uint8Array(n); // ST : 0 non trié, 1 gardé, 2 écarté
  for (let i = 0; i < n; i++) { const rot = (RAW[i * 6 + 4] * Math.PI) / 180; COS[i] = Math.cos(rot); SIN[i] = Math.sin(rot); }
  const BT = 1000; // taille des tuiles d'immeubles (m)
  const tiles = bucketByTile(n, (i, p) => { p[0] = RAW[i * 6]; p[1] = RAW[i * 6 + 1]; }, BT);
  // grille d'occupation (cases de 32 m) : pour chaque case, les bâtiments dont le cercle englobant la touche
  const OC = 32;
  let bx0 = Infinity, bx1 = -Infinity, bz0 = Infinity, bz1 = -Infinity;
  for (let i = 0; i < n; i++) { const x = RAW[i * 6], z = RAW[i * 6 + 1]; if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (z < bz0) bz0 = z; if (z > bz1) bz1 = z; }
  if (!n) { bx0 = bz0 = 0; bx1 = bz1 = 1; }
  const ox0 = Math.floor((bx0 - 80) / OC), oz0 = Math.floor((bz0 - 80) / OC), ow = Math.floor((bx1 + 80) / OC) - ox0 + 1, oh = Math.floor((bz1 + 80) / OC) - oz0 + 1;
  const oStart = new Int32Array(ow * oh + 1);
  const eachCell = (i, fn) => {
    const x = RAW[i * 6], z = RAW[i * 6 + 1], r = Math.hypot(RAW[i * 6 + 2], RAW[i * 6 + 3]) * 0.5;
    for (let cz = Math.floor((z - r) / OC) - oz0, c1 = Math.floor((z + r) / OC) - oz0; cz <= c1; cz++) for (let cx = Math.floor((x - r) / OC) - ox0, c2 = Math.floor((x + r) / OC) - ox0; cx <= c2; cx++) fn(cz * ow + cx);
  };
  for (let i = 0; i < n; i++) eachCell(i, (c) => { oStart[c + 1]++; });
  for (let c = 0; c < ow * oh; c++) oStart[c + 1] += oStart[c];
  const oItems = new Int32Array(oStart[ow * oh]);
  { const f = oStart.slice(0, ow * oh); for (let i = 0; i < n; i++) eachCell(i, (c) => { oItems[f[c]++] = i; }); }
  /** Le point (avec marge) est-il dans un immeuble ? Instantané partout (index global). self = indice à ignorer. */
  function inBuilding(x, z, pad = 0, self = -1) {
    const cx = Math.floor(x / OC) - ox0, cz = Math.floor(z / OC) - oz0;
    if (cx < 0 || cz < 0 || cx >= ow || cz >= oh) return false;
    const c = cz * ow + cx;
    for (let k = oStart[c], e = oStart[c + 1]; k < e; k++) {
      const i = oItems[k]; if (i === self || ST[i] === 2) continue;
      const o = i * 6, dx = x - RAW[o], dz = z - RAW[o + 1], lx = dx * COS[i] - dz * SIN[i], lz = dx * SIN[i] + dz * COS[i];
      if (Math.abs(lx) < RAW[o + 2] * 0.5 * SC[i] + pad && Math.abs(lz) < RAW[o + 3] * 0.5 * SC[i] + pad) return true;
    }
    return false;
  }
  /** Trie un bâtiment (une seule fois) : écarté s'il est sur un monument, dans l'eau, sous un pont ; rogné s'il mord sur une chaussée. */
  function sort(i) {
    if (ST[i]) return ST[i] === 1;
    const o = i * 6, x = RAW[o], z = RAW[o + 1], w = RAW[o + 2], d = RAW[o + 3];
    const drop = () => { ST[i] = 2; return false; };
    if (!(w > 2.5 && d > 2.5) || !(RAW[o + 5] > 0)) return drop();
    for (const l of LANDMARKS) { const lim = l.radius + Math.min(w, d) * 0.5; const dx = x - l.x, dz = z - l.z; if (dx * dx + dz * dz < lim * lim) return drop(); }
    if (i < nData && !procedural) {
      // les données réelles sont des rectangles englobants : on recule le côté qui mord sur une chaussée (trimToRoadway) ;
      // le rectangle rogné remplace l'original dans RAW (SC reste à 1 ; la grille d'occupation, faite sur l'original, l'englobe)
      if (masks.isWater(x, z)) return drop();
      const tr = trimToRoadway(net, x, z, w, d, COS[i], SIN[i]);
      if (!tr) return drop();
      // édicules cartographiés aux culées des ponts : déjà construits avec le pont
      if (river && Math.max(tr.w, tr.d) < 10 && river.nearDeck(tr.x, tr.z, 7)) return drop();
      if (tr.cut) { RAW[o] = tr.x; RAW[o + 1] = tr.z; RAW[o + 2] = tr.w; RAW[o + 3] = tr.d; }
    }
    ST[i] = 1;
    return true;
  }

  /** Appelle fn(i) pour chaque bâtiment rangé dans la case d'occupation du point (cercle englobant : à l'appelant d'affiner). */
  function forEachAt(x, z, fn) {
    const cx = Math.floor(x / OC) - ox0, cz = Math.floor(z / OC) - oz0;
    if (cx < 0 || cz < 0 || cx >= ow || cz >= oh) return;
    const c = cz * ow + cx;
    for (let k = oStart[c], e = oStart[c + 1]; k < e; k++) fn(oItems[k]);
  }
  // style et type de toit (profil de la ville), calculés une fois après le tri : ils fixent le rez-de-chaussée, donc la tolérance d'assise
  const STY = new Float32Array(n).fill(NaN), SRT = new Uint8Array(n);
  const sMeta = { kind: '', wall: '', roof: '', levels: 0 }, sb = { x: 0, z: 0, w: 0, d: 0, h: 0, kind: '', wall: '', roof: '', levels: 0 };
  /** Style du bâtiment i (après sort(i) : le rognage SC entre dans le choix du style). */
  function styleOf(i) {
    if (STY[i] === STY[i]) return;
    const o = i * 6, x = RAW[o], z = RAW[o + 1];
    metaOf(i, sMeta);
    sb.x = x; sb.z = z; sb.w = RAW[o + 2] * SC[i]; sb.d = RAW[o + 3] * SC[i]; sb.h = Math.min(Math.max(RAW[o + 5], 3.2), 90);
    sb.kind = sMeta.kind; sb.wall = sMeta.wall; sb.roof = sMeta.roof; sb.levels = sMeta.levels;
    const st = profile.buildingStyle(ctx, sb, hash2(Math.round(x * 7) + 11, Math.round(z * 7) - 5));
    STY[i] = st.style; SRT[i] = st.roof | 0;
  }
  // faces mitoyennes : le mur est collé à un voisin → pignon aveugle (bit par face, ordre de FACES). Calculé une fois, les
  // voisins triés d'abord (le rognage les déplace) : l'assise (faces à ouvertures) et le shader voient le même masque.
  const FM = new Uint8Array(n).fill(255);
  function faceMask(i) {
    if (FM[i] !== 255) return FM[i];
    const o = i * 6, x = RAW[o], z = RAW[o + 1], hw = (RAW[o + 2] * SC[i]) / 2, hd = (RAW[o + 3] * SC[i]) / 2, c = COS[i], s = SIN[i];
    let blind = 0;
    for (let f = 0; f < 4; f++) {
      const [nx, nz] = FACES[f], tx = nz, tz = -nx;
      const half = Math.abs(nx) * hw + Math.abs(nz) * hd, L2 = Math.abs(tx) * hw + Math.abs(tz) * hd;
      let inside = 0;
      for (const u of [-0.6, 0, 0.6]) {
        const lx = nx * (half + 0.9) + tx * L2 * u, lz = nz * (half + 0.9) + tz * L2 * u, px = x + lx * c + lz * s, pz = z - lx * s + lz * c;
        forEachAt(px, pz, sort);
        if (inBuilding(px, pz, 0, i)) inside++;
      }
      if (inside >= 2) blind |= 1 << f;
    }
    return (FM[i] = blind);
  }
  // assise sur le relief (footing), calculée une fois après le tri : base du rez-de-chaussée, bas des murs, pente
  const FB = new Float32Array(n).fill(NaN), FLo = new Float32Array(n), FSl = new Uint8Array(n), fTmp = { base: 0, bottom: 0, hi: 0, lo: 0, hiO: 0, sloped: false, g: [0, 0, 0, 0] };
  /** Assise du bâtiment i (après sort(i) : le rognage modifie l'emprise) ; niveau de rue borné au pied des seules faces à ouvertures. */
  function foot(i) {
    if (FB[i] === FB[i]) return;
    styleOf(i);
    const o = i * 6, w = RAW[o + 2] * SC[i], d = RAW[o + 3] * SC[i], h = Math.min(Math.max(RAW[o + 5], 3.2), 90), he = heOf(h, STY[i]);
    footing(baseHeightAt, RAW[o], RAW[o + 1], w, d, COS[i], SIN[i], fTmp, footTol(he, STY[i]), footPlinth(STY[i]), ~faceMask(i) & 15, footTolBlind(he));
    FB[i] = fTmp.base; FLo[i] = fTmp.bottom; FSl[i] = fTmp.sloped ? 1 : 0;
  }
  // hauteur absolue du toit praticable (contrat v7) : base du rez-de-chaussée (footing) + hauteur du gabarit (+ demi-toit des styles ≥ 5) ; NaN = pas encore calculé
  const ROOF = new Float32Array(n).fill(NaN);
  /** Toit du bâtiment i (à appeler après sort(i) : le rognage SC entre dans le choix du style). */
  function roofY(i) {
    let r = ROOF[i];
    if (r === r) return r;
    const o = i * 6, w = RAW[o + 2] * SC[i], d = RAW[o + 3] * SC[i], h = Math.min(Math.max(RAW[o + 5], 3.2), 90);
    foot(i);
    r = FB[i] + h + (STY[i] > 4.5 ? roofRise(SRT[i], w, d) * 0.5 : 0);
    return (ROOF[i] = r);
  }

  const unit = unitGeometry(THREE);
  // relief sous les façades, pour le shader (pied de chaque travée de rez-de-chaussée) : baseHeightAt aux nœuds de la
  // grille d'altitudes de la ville (worldData.terrain) — le filtrage bilinéaire du GPU restitue alors exactement le
  // relief de shared/terrain.js, bords compris (même saturation) ; sans grille (repli analytique ou ville plate) :
  // rééchantillonnage sur l'emprise des immeubles (pas ≥ 12 m, ~640 texels de côté). Demi-flottants sur deux canaux :
  // r = altitude arrondie au demi-flottant (pas de 3 cm entre 32 et 64 m, 6 cm entre 64 et 128 m), g = le reste (exact au
  // 1/100 mm près) ; le filtrage bilinéaire étant linéaire, r + g filtrés = altitude filtrée, sans marches sur la ligne de
  // sol peinte. data = r seul (audits d'avant), fine = g.
  const hgt = (() => {
    const tg = worldData.terrain, grid = tg && tg.nx > 1 && tg.nz > 1 && tg.cell > 0, DU = THREE.DataUtils;
    const S = grid ? +tg.cell : Math.max(12, Math.max(bx1 - bx0, bz1 - bz0) / 640), x0 = grid ? +tg.x0 : bx0 - 80, z0 = grid ? +tg.z0 : bz0 - 80;
    const nx = grid ? tg.nx | 0 : Math.ceil((bx1 + 80 - x0) / S) + 1, nz = grid ? tg.nz | 0 : Math.ceil((bz1 + 80 - z0) / S) + 1, data = new Uint16Array(nx * nz), fine = new Uint16Array(nx * nz), rg = new Uint16Array(2 * nx * nz);
    for (let j = 0; j < nz; j++) for (let c = 0; c < nx; c++) {
      const i = j * nx + c, v = baseHeightAt(x0 + c * S, z0 + j * S), hv = DU.toHalfFloat(v);
      data[i] = rg[2 * i] = hv; fine[i] = rg[2 * i + 1] = DU.toHalfFloat(v - DU.fromHalfFloat(hv));
    }
    const tex = new THREE.DataTexture(rg, nx, nz, THREE.RGFormat, THREE.HalfFloatType);
    tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
    return { uHgt: { value: tex }, uHgtR: { value: new THREE.Vector4(x0 - S / 2, z0 - S / 2, 1 / (nx * S), 1 / (nz * S)) }, x0, z0, S, nx, nz, data, fine };
  })();
  const { mat, depth } = createBuildingMaterial(THREE, uniforms, Q, false, hgt);
  const loaded = new Map(); // clé de tuile -> objet de tuile
  /** Générateur : construit la tuile d'immeubles (ix, iz). */
  function* buildTile(ix, iz) {
    const rg = tiles.range(ix, iz); if (!rg) return null;
    const A = [], Bv = [], C = [], col = [];
    let maxR = 0, minY = Infinity, maxY = -Infinity, steps = 0;
    for (let k = rg[0]; k < rg[1]; k++) {
      const i = tiles.items[k];
      if ((++steps & 31) === 0) yield;
      if (!sort(i)) continue;
      const o = i * 6, x = RAW[o], z = RAW[o + 1], w = RAW[o + 2] * SC[i], d = RAW[o + 3] * SC[i], c = COS[i], s = SIN[i];
      const h = Math.min(Math.max(RAW[o + 5], 3.2), 90), hw = w / 2, hd = d / 2, rot = (RAW[o + 4] * Math.PI) / 180;
      // assise : grille d'étages au sol du centre, relevée si l'amont l'enterre de plus de la tolérance (footing) ; murs jusqu'au point bas − 1 m
      foot(i);
      const base = FB[i], lo = FLo[i];
      const seed = hash2(Math.round(x * 3), Math.round(z * 3)) * 100;
      const st = { style: STY[i], roof: SRT[i] };
      // faces mitoyennes : pignons aveugles (masque calculé avec l'assise, voir faceMask)
      let blind = faceMask(i);
      if (FSl[i]) blind |= 16; // bit 4 : emprise en pente (le shader de façade lit alors le relief sous la façade)
      // styles ≥ 5 : la hauteur des données est celle de l'égout, le toit s'ajoute (même formule que mzRoofT dans facade.js)
      A.push(x, base, z, rot); Bv.push(w, d, st.style > 4.5 ? h + roofRise(st.roof | 0, w, d) : h, seed); C.push(blind, st.style, base - lo, st.roof | 0);
      // styles ≥ 5 : le toit praticable est à h + roofRise / 2 ; la boîte monte d'autant (− 0,2 m) pour qu'on ne traverse pas la pente de côté
      col.push(x, z, hw, hd, rot, base + h + (st.style > 4.5 ? Math.max(0, roofRise(st.roof | 0, w, d) * 0.5 - 0.2) : 0));
      maxR = Math.max(maxR, Math.hypot(hw, hd)); minY = Math.min(minY, lo); maxY = Math.max(maxY, base + h + 2);
    }
    const cnt = A.length / 4; if (!cnt) return null;
    const g = new THREE.InstancedBufferGeometry();
    for (const k of ['position', 'aFn', 'aPart', 'aSlot', 'aNrm']) g.setAttribute(k, unit[k]);
    g.setIndex(unit.index);
    const a = new Float32Array(A), b = new Float32Array(Bv), c = new Float32Array(C);
    g.setAttribute('iA', new THREE.InstancedBufferAttribute(a, 4));
    g.setAttribute('iB', new THREE.InstancedBufferAttribute(b, 4));
    g.setAttribute('iC', new THREE.InstancedBufferAttribute(c, 4));
    g.instanceCount = cnt;
    let cx = 0, cz = 0;
    for (let i = 0; i < cnt; i++) { cx += a[i * 4]; cz += a[i * 4 + 2]; }
    cx /= cnt; cz /= cnt; const cy = (minY + maxY) / 2;
    let r2 = 0; for (let i = 0; i < cnt; i++) r2 = Math.max(r2, (a[i * 4] - cx) ** 2 + (a[i * 4 + 2] - cz) ** 2);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), Math.hypot(Math.sqrt(r2) + maxR, (maxY - minY) / 2));
    const m = new THREE.Mesh(g, mat);
    m.customDepthMaterial = depth;
    m.castShadow = Q.shadows; m.receiveShadow = true; m.matrixAutoUpdate = false; m.name = 'immeubles';
    scene.add(m);
    const t = { mesh: m, a, b, c, n: cnt, col: new Float32Array(col), key: tileKeyI(ix, iz), ix, iz, center: g.boundingSphere.center, radius: g.boundingSphere.radius, shapes: null };
    loaded.set(t.key, t); nearDirty = true;
    return t;
  }

  // ---------- détails en volume pour les immeubles proches (1 seul draw call, tampon d'instances dynamique)
  let detail = null, nearDirty = true;
  if (Q.detailLod[1] > 0) {
    const CAP = 1600, du = detailGeometry(THREE);
    const g = new THREE.InstancedBufferGeometry();
    for (const k of ['position', 'aFn', 'aPart', 'aSlot', 'aNrm']) g.setAttribute(k, du[k]);
    g.setIndex(du.index);
    const A = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4), B = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4), C = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4);
    for (const at of [A, B, C]) at.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iA', A); g.setAttribute('iB', B); g.setAttribute('iC', C);
    g.instanceCount = 0;
    const m = new THREE.Mesh(g, createBuildingMaterial(THREE, uniforms, Q, true, hgt).mat);
    m.frustumCulled = false; m.castShadow = false; m.receiveShadow = true; m.matrixAutoUpdate = false; m.name = 'immeubles-details'; m.visible = false;
    scene.add(m);
    let lx = Infinity, lz = Infinity;
    detail = {
      mesh: m, count: 0,
      update(cam) {
        if (!nearDirty && Math.abs(cam.x - lx) + Math.abs(cam.z - lz) < 10) return;
        lx = cam.x; lz = cam.z; nearDirty = false;
        const R = Q.detailLod[1] + 12; let k = 0;
        for (let ix = Math.floor((cam.x - R - 40) / BT); ix <= Math.floor((cam.x + R + 40) / BT); ix++) for (let iz = Math.floor((cam.z - R - 40) / BT); iz <= Math.floor((cam.z + R + 40) / BT); iz++) {
          const t = loaded.get(tileKeyI(ix, iz)); if (!t) continue;
          for (let i = 0; i < t.n && k < CAP; i++) {
            const o = i * 4;
            if (Math.hypot(t.a[o] - cam.x, t.a[o + 2] - cam.z) - 0.5 * Math.max(t.b[o], t.b[o + 1]) > R) continue;
            A.array.set(t.a.subarray(o, o + 4), k * 4); B.array.set(t.b.subarray(o, o + 4), k * 4); C.array.set(t.c.subarray(o, o + 4), k * 4); k++;
          }
        }
        A.needsUpdate = B.needsUpdate = C.needsUpdate = true;
        g.instanceCount = k; detail.count = k; m.visible = k > 0;
      },
    };
  }
  return {
    total: n, procedural, inBuilding, detail, loaded, buildTile, size: BT,
    forEachAt, sort, roofY, rect: { RAW, COS, SIN, SC, ST },
    /** Assise du bâtiment i (audits) : { base, bottom, sloped, style } ; null s'il est écarté. */
    footingOf(i) { if (!sort(i)) return null; foot(i); return { base: FB[i], bottom: FLo[i], sloped: !!FSl[i], style: STY[i], roof: SRT[i], blind: faceMask(i) }; },
    hgt,
    has: (ix, iz) => !!tiles.range(ix, iz),
    dispose(t) { if (!t) return; scene.remove(t.mesh); t.mesh.geometry.dispose(); loaded.delete(t.key); nearDirty = true; },
    count() { let c = 0; for (const t of loaded.values()) c += t.n; return c; },
    update(cam) {
      for (const t of loaded.values()) {
        const dist = Math.hypot(t.center.x - cam.x, t.center.z - cam.z) - t.radius;
        t.mesh.geometry.setDrawRange(0, Q.chimneys && dist < Q.detailDist ? unit.indexCount : BASE_INDEX_COUNT);
      }
      detail?.update(cam);
    },
  };
}
