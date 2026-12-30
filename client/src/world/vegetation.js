// Arbres : platanes d'alignement le long des avenues/boulevards/quais et arbres de parc.
// Instanciés par tuile, deux niveaux de détail (proche / lointain) triés ARBRE PAR ARBRE selon la distance réelle
// (contrat v7) : un tampon SOURCE des matrices par tuile, indexé par rec.j (lu et écrit par damage.js), et deux tampons
// compactés « proche » / « lointain », reremplis seulement pour les tuiles qui croisent l'anneau Q.treeNear × 1,1.
import { baseHeightAt, heightAt } from '@shared/terrain.js';
import { TILE, tileKeyI, mulberry32, hash2, bucketByTile } from './util.js';
import { C_GRASS, C_FOREST, C_GARDEN, C_FIELD, C_PITCH } from './masks.js';
import { createLeafTextures } from './textures.js';
import { Y_WALK } from './streets.js';
import { nearFade } from '../core/nearfade.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

// Enveloppe du houppier (géométrie ci-dessous, échelle 1) : sommet ≈ 15,5 m (LOD lointain : cy + 2,4 + 2,9 × 1,15),
// rayon horizontal ≈ 4,6 m (masses latérales à 0,72 RX + 2,6 m de rayon).
export const CROWN_TOP = 15.5, CROWN_R = 4.6;
const RING = (() => { const a = [[0, 0]]; for (let k = 0; k < 4; k++) a.push([Math.cos(k * Math.PI / 2 + Math.PI / 4) * 0.5, Math.sin(k * Math.PI / 2 + Math.PI / 4) * 0.5]); for (let k = 0; k < 8; k++) a.push([Math.cos(k * Math.PI / 4), Math.sin(k * Math.PI / 4)]); return a; })();
/**
 * Le houppier d'un arbre (pied en (x, y, z), sommet à yTop, rayon R) est-il traversé par une surface surélevée (tablier
 * de pont routier, rampe, viaduc) ? On sonde 13 points de son emprise : surf(px, pz, yTop) rend la surface praticable la
 * plus haute sous yTop + 1,2 (couche de relief, comme heightAt) ; elle coupe le houppier si elle dépasse à la fois le sol
 * nu de ce point (base) et le pied de l'arbre d'au moins 1 m. skip(px, pz) : point à ignorer (dans un immeuble : toits).
 * Fonction pure (testée sous Node).
 */
export function crownBlocked(x, z, y, yTop, R, surf, base, skip) {
  for (const [u, v] of RING) {
    const px = x + u * R, pz = z + v * R;
    if (skip && skip(px, pz)) continue;
    const h = surf(px, pz, yTop);
    if (h > y + 1.0 && h > base(px, pz) + 0.5 && h < yTop + 1.2) return true;
  }
  return false;
}

function treeGeometry(THREE, lod, seed) {
  const rnd = mulberry32(seed);
  const pos = [], col = [], uv = [], idx = [];
  const push = (g, color, crown, uvScale = 1) => {
    const p = g.attributes.position, u = g.attributes.uv, base = pos.length / 3;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      const c = color(p.getX(i), p.getY(i), p.getZ(i));
      col.push(c[0], c[1], c[2], crown);
      uv.push(u ? u.getX(i) * uvScale : 0, u ? u.getY(i) * uvScale : 0);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(base + g.index.getX(i));
    else for (let i = 0; i < p.count; i++) idx.push(base + i);
  };
  const bark = () => [1, 1, 1];
  const trunkH = 5.2;
  const tg = new THREE.CylinderGeometry(0.16, 0.27, trunkH, lod ? 5 : 8, 1, true); tg.translate(0, trunkH / 2, 0);
  push(tg, bark, 0, 3);
  // houppier ovoïde : masses de feuillage réparties sur une enveloppe en œuf
  const blobs = [];
  const cy = trunkH + 4.3, RX = 3.6, RY = 4.6;
  if (!lod) {
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + rnd(), len = 3.2 + rnd() * 1.0, tilt = 0.5 + rnd() * 0.3;
      const bg = new THREE.CylinderGeometry(0.045, 0.12, len, 5, 1, true); bg.translate(0, len / 2, 0);
      bg.rotateZ(-tilt); bg.rotateY(a); bg.translate(0, trunkH - 0.6, 0);
      push(bg, bark, 0, 3);
    }
    blobs.push([0, cy, 0, 3.1]);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + rnd() * 0.6, e = -0.35 + rnd() * 0.5; blobs.push([Math.cos(a) * Math.cos(e) * RX * 0.72, cy + Math.sin(e) * RY * 0.7 - 0.6, Math.sin(a) * Math.cos(e) * RX * 0.72, 2.0 + rnd() * 0.6]); }
    for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + rnd() * 0.8; blobs.push([Math.cos(a) * RX * 0.42, cy + RY * 0.48 + rnd() * 0.5, Math.sin(a) * RX * 0.42, 1.8 + rnd() * 0.5]); }
    blobs.push([0.2, cy + RY * 0.82, -0.1, 1.7]);
  } else blobs.push([0, cy - 0.2, 0, 3.7], [0.3, cy + 2.4, 0.2, 2.9]);
  for (const [bx, by, bz, br] of blobs) {
    let ig = new THREE.IcosahedronGeometry(br, lod ? 0 : 1);
    ig.deleteAttribute('normal'); ig.deleteAttribute('uv'); ig = mergeVertices(ig, 1e-3);
    const p = ig.attributes.position;
    const u = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const n = lod ? 1.08 : 0.94 + 0.16 * Math.sin(x * 2.3 + seed) * Math.sin(y * 2.9 + 1.3) * Math.sin(z * 2.1 + 0.7) + 0.07 * hash2(Math.round(x * 40) + Math.round(z * 17), Math.round(y * 40));
      const sy = lod ? 1.15 : 0.92;
      p.setXYZ(i, bx + x * n, by + y * n * sy, bz + z * n);
      u[i * 2] = Math.atan2(z, x) * br * 0.42 + bx * 0.3; u[i * 2 + 1] = (by + y) * 0.42;
    }
    ig.setAttribute('uv', new THREE.BufferAttribute(u, 2));
    const lo = trunkH + 0.3, hi = cy + RY;
    push(ig, (x, y, z) => {
      // plus sombre en bas et vers l'intérieur, plus clair et chaud au sommet
      const t = Math.min(1, Math.max(0, (y - lo) / (hi - lo))), rad = Math.min(1, Math.hypot(x, z) / RX);
      const k = (0.62 + 0.5 * t) * (0.8 + 0.25 * rad) + 0.06 * Math.sin(x * 1.7 + z * 2.3);
      return [0.9 * k * (1 + 0.18 * t), 1.0 * k, 0.74 * k * (1 - 0.15 * t)];
    }, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 4));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * Arbres de la ville, diffusés par tuile : arbres réels (pois.trees, treeRows), alignements le long des voies
 * plantées, semis des parcs, bois et jardins (d'après la classe de sol). Tout est déterministe (aléa par position).
 */
export function createVegetation(ctx, net, masks, river, bld, Q, profile, extraTrees = []) {
  const { THREE, scene, LANDMARKS } = ctx;
  const leaf = createLeafTextures(THREE, Q.texSize >= 512 ? 256 : 128);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: leaf.map, roughness: 0.82, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    // normales du feuillage redressées vers le ciel : lumière plus douce, dessous moins noirs
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vTP;\nvarying vec3 vTN;\nvarying float vTD;')
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
vTP = position; vTN = normal;
#ifdef USE_INSTANCING
vTD = distance((modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xz, cameraPosition.xz);
#else
vTD = 99.0;
#endif
#ifdef USE_COLOR_ALPHA
if (color.a > 0.5) objectNormal = normalize(objectNormal + vec3(0.0, 0.6, 0.0));
#endif`);
    sh.uniforms.uNearFade = nearFade;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vTP;\nvarying vec3 vTN;\nvarying float vTD;\nuniform float uNearFade;')
      .replace('#include <map_fragment>', `
// feuillage : texture projetée sur 3 axes (pas d'étirement), découpe en dentelle sur la silhouette
vec3 tw = pow(abs(normalize(vTN)), vec3(3.0)); tw /= (tw.x + tw.y + tw.z);
vec4 leafT = texture2D(map, vTP.zy * 0.37) * tw.x + texture2D(map, vTP.xz * 0.37) * tw.y + texture2D(map, vTP.xy * 0.37) * tw.z;
vec4 leafB = texture2D(map, vTP.zy * 0.083 + 0.3) * tw.x + texture2D(map, vTP.xz * 0.083 + 0.3) * tw.y + texture2D(map, vTP.xy * 0.083 + 0.3) * tw.z;
`)
      .replace('#include <alphatest_fragment>', `
#ifdef USE_COLOR_ALPHA
{
  float ndv = abs(dot(normalize(vNormal), normalize(vViewPosition)));
  float lw = fwidth(vTP.x) + fwidth(vTP.y);
  if (vColor.a > 0.5) {
    if (ndv < 0.38 && leafT.a < (0.38 - ndv) * 2.4 * (1.0 - smoothstep(0.25, 0.8, lw))) discard;
    diffuseColor.rgb *= leafT.rgb * (0.55 + 0.9 * leafB.g) * 1.45;
  } else {
    // tronc entre la caméra d'épaule et le joueur : il s'efface en entier (missions d'agent seulement, core/nearfade.js)
    if (uNearFade > 0.0 && 1.0 - uNearFade * (1.0 - smoothstep(2.3, 3.1, vTD)) < fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) + 0.001) discard;
    diffuseColor.rgb = vec3(0.2, 0.175, 0.135) * (0.45 + 0.9 * leafB.g) * (0.75 + 0.4 * leafT.g);
  }
}
#endif`);
  };
  mat.customProgramCacheKey = () => 'mz-tree2';
  const geoNear = [treeGeometry(THREE, 0, 11), treeGeometry(THREE, 0, 29)], geoFar = [treeGeometry(THREE, 1, 11), treeGeometry(THREE, 1, 29)];
  const tint = profile.treeTint || [0.115, 0.185, 0.06];
  const nearLandmark = (x, z, pad) => { for (const l of LANDMARKS) if ((x - l.x) ** 2 + (z - l.z) ** 2 < (l.radius + pad) ** 2) return true; return false; };

  // ---------- arbres réels (pois.json) rangés par tuile ; alignements réels (treeRows) par tuile
  const pois = ctx.worldData.pois;
  const PT = Array.isArray(pois?.trees) || ArrayBuffer.isView(pois?.trees) ? pois.trees : [];
  const realTrees = PT.length >= 1600;
  const nPT = PT.length >> 1;
  const ptTiles = bucketByTile(nPT, (i, p) => { p[0] = PT[i * 2]; p[1] = PT[i * 2 + 1]; });
  const rowTiles = new Map();
  // arbres fournis par d'autres parties du module (doubles alignements de platanes des canaux)
  for (let i = 0; i + 1 < extraTrees.length; i += 2) { const key = tileKeyI(Math.floor(extraTrees[i] / TILE), Math.floor(extraTrees[i + 1] / TILE)); let arr = rowTiles.get(key); if (!arr) rowTiles.set(key, (arr = [])); arr.push(extraTrees[i], extraTrees[i + 1]); }
  for (const row of Array.isArray(pois?.treeRows) ? pois.treeRows : []) {
    const pts = row?.points; if (!Array.isArray(pts)) continue;
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k], b = pts[k + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(L / 9));
      for (let j = 0; j < n; j++) { const x = a[0] + ((b[0] - a[0]) * j) / n, z = a[1] + ((b[1] - a[1]) * j) / n, key = tileKeyI(Math.floor(x / TILE), Math.floor(z / TILE)); let arr = rowTiles.get(key); if (!arr) rowTiles.set(key, (arr = [])); arr.push(x, z); }
    }
  }
  const okSpot = (x, z) => Number.isFinite(x) && Number.isFinite(z) && !masks.nearWater(x, z, 3) && !bld.inBuilding(x, z, 1.4) && !nearLandmark(x, z, 4) && net.edgeDistance(x, z, false) > 0.6 && !net.inZone(x, z, 2);
  // densité du semis par classe de sol : pas du treillis (m) et probabilité de garder un point
  const SOW = new Float32Array(32), KEEP = new Float32Array(16);
  SOW[C_GRASS] = realTrees ? 20 : 13; KEEP[C_GRASS] = 1; SOW[C_FOREST] = 8.5; KEEP[C_FOREST] = 0.9; SOW[C_GARDEN] = 21; KEEP[C_GARDEN] = 0.5; SOW[C_FIELD] = 0; SOW[C_PITCH] = 0;

  const loaded = new Map();
  let anyDirty = true, lcx = Infinity, lcy = Infinity, lcz = Infinity, nearDrawn = 0, farDrawn = 0;
  const R_NEAR = Q.treeNear, R_OUT = Q.treeNear * 1.1; // hystérésis de 10 %
  const debug = { allNear: false }; // mise au point (sondes) : ancien comportement, toute la tuile proche en détail proche
  /**
   * Recopie le tampon source d'une tuile vers ses deux tampons compactés. mixed : choix arbre par arbre selon la distance
   * 3D à la caméra ; sinon tout en lointain. Une matrice nulle (arbre arraché) ne va dans aucun des deux.
   */
  function refill(t, cam, mixed) {
    const n = t.n, S = t.srcM, C = t.srcC, P = t.pos, F = t.flag;
    const nm = t.near.instanceMatrix.array, fm = t.far.instanceMatrix.array, nc = t.near.instanceColor.array, fc = t.far.instanceColor.array;
    const r0 = R_NEAR * R_NEAR, r1 = R_OUT * R_OUT;
    let kn = 0, kf = 0;
    for (let j = 0; j < n; j++) {
      const o = j * 16;
      if (S[o] === 0 && S[o + 5] === 0 && S[o + 10] === 0) { F[j] = 0; continue; }
      let nr = 0;
      if (mixed) { const dx = P[j * 3] - cam.x, dy = P[j * 3 + 1] - cam.y, dz = P[j * 3 + 2] - cam.z, d2 = dx * dx + dy * dy + dz * dz; nr = debug.allNear ? 1 : d2 < r0 ? 1 : d2 > r1 ? 0 : F[j]; }
      F[j] = nr;
      if (nr) { const q = kn * 16; for (let k = 0; k < 16; k++) nm[q + k] = S[o + k]; nc[kn * 3] = C[j * 3]; nc[kn * 3 + 1] = C[j * 3 + 1]; nc[kn * 3 + 2] = C[j * 3 + 2]; kn++; }
      else { const q = kf * 16; for (let k = 0; k < 16; k++) fm[q + k] = S[o + k]; fc[kf * 3] = C[j * 3]; fc[kf * 3 + 1] = C[j * 3 + 1]; fc[kf * 3 + 2] = C[j * 3 + 2]; kf++; }
    }
    if (kn || t.near.count) { t.near.instanceMatrix.needsUpdate = true; t.near.instanceColor.needsUpdate = true; }
    t.far.instanceMatrix.needsUpdate = true; t.far.instanceColor.needsUpdate = true;
    t.near.count = kn; t.far.count = kf; t.state = mixed ? 2 : 1; t.dirty = false;
  }
  const dummy = new THREE.Object3D(), col3 = new THREE.Color(), o = { _k: 0 };
  // arbres écartés parce que leur houppier traverserait un ouvrage (tablier, rampe) : edgeDistance(.., false) ne voit
  // que le niveau du sol, un arbre planté sous un pont routier passait donc le filtre (feuillage dans la chaussée)
  let underDeck = 0;
  const inBld0 = (px, pz) => bld.inBuilding(px, pz, 0);
  /** Générateur : arbres de la tuile (ix, iz). Retourne { near, far, sphere, col (collisions), recs } ou null. */
  function* buildTile(ix, iz) {
    const key = tileKeyI(ix, iz), variant = (ix * 3 + iz * 5) & 1, ox = ix * TILE, oz = iz * TILE;
    const A = [], recs = [], col = [];
    const add = (x, z, scale, y) => {
      const h1 = hash2(Math.round(x * 13), Math.round(z * 13)), h2 = hash2(Math.round(z * 17) + 3, Math.round(x * 17));
      const sy = scale * (0.92 + 0.16 * (0.86 + h1 * 0.22));   // échelle verticale de la matrice (voir plus bas)
      if (crownBlocked(x, z, y, y + CROWN_TOP * sy, CROWN_R * scale, heightAt, baseHeightAt, inBld0)) { underDeck++; return; }
      A.push(x, y, z, h1 * 6.283, scale, 0.82 + h2 * 0.3, 0.86 + h1 * 0.22);
      const rec = { type: 'tree', x, y, z, scale, variant, group: null, j: recs.length, tileRef: null };
      recs.push(rec);
      col.push({ kind: 'circle', x, z, r: 0.32 * scale, bottom: y - 2, top: y + 5, tag: 'tree', data: rec });
    };
    let steps = 0;
    // ---------- arbres réels
    const rg = ptTiles.range(ix, iz);
    if (rg) {
      const stepN = Math.max(1, Math.ceil((rg[1] - rg[0]) / 1500)); // plafond par tuile
      for (let k = rg[0]; k < rg[1]; k += stepN) {
        const i = ptTiles.items[k], x = PT[i * 2], z = PT[i * 2 + 1], hh = hash2(Math.round(x * 5), Math.round(z * 5));
        if ((++steps & 63) === 0) yield;
        const bh = river?.bergeHeight ? river.bergeHeight(x, z) : undefined; // arbres réels plantés sur une berge basse
        if (bh !== undefined) { if (bh === river.Y_B && river.bergeHeight(x + 1.2, z) === bh && river.bergeHeight(x - 1.2, z) === bh && river.bergeHeight(x, z + 1.2) === bh && river.bergeHeight(x, z - 1.2) === bh) add(x, z, 0.7 + hh * 0.3, bh); continue; }
        if (okSpot(x, z)) add(x, z, 0.72 + hh * 0.4, baseHeightAt(x, z) + (masks.isPark(x, z) ? 0 : Y_WALK));
      }
    }
    const rows = rowTiles.get(key);
    if (rows) for (let k = 0; k < rows.length; k += 2) { const x = rows[k], z = rows[k + 1]; if (okSpot(x, z)) add(x, z, 0.85 + hash2(Math.round(x * 5), Math.round(z * 5)) * 0.25, baseHeightAt(x, z) + Y_WALK); }
    yield;
    // ---------- alignements le long des voies plantées (positions fixées par l'abscisse : identiques d'une tuile à l'autre)
    for (const [ri, sA, sB] of net.tilePieces.get(key) || []) {
      const r = net.roads[ri];
      if (r._ped || r._sw < 3 || !r._trees || (realTrees && r._trees < 2)) continue;
      const sc = r._sw >= 5 ? 1 : r._sw >= 4 ? 0.88 : 0.72;
      const step = (r._sw >= 4 ? 10.5 : 12) / Math.max(0.35, Q.treeDensity);
      for (const [s0, s1] of net.freeRuns(r)) {
        const a = s0 + 8, b = s1 - 8; if (b - a < 6 || b < sA || a > sB) continue;
        const n = Math.max(1, Math.floor((b - a) / step));
        for (let i = 0; i <= n; i++) {
          const hh = hash2(ri * 31 + i, 77), s = a + ((b - a) * i) / n + (hh - 0.5) * 0.8;
          for (const sg of r._trees > 1 ? [1, -1, 2, -2] : [1, -1]) {
            // 2e rangée (très larges trottoirs) au milieu du trottoir, en quinconce
            const ss = s + (Math.abs(sg) > 1 ? step * 0.5 : 0);
            if (ss < sA || ss >= sB) continue;
            net.pointAt(r, ss, Math.sign(sg) * (r._hw + (Math.abs(sg) > 1 ? r._sw * 0.62 : Math.min(1.7, r._sw * 0.45))), o);
            if (o.e !== 0 && Math.abs(o.e) > 0.3) continue;
            if (net.inZone(o.x, o.z, 3)) continue;
            if (masks.nearWater(o.x, o.z, 4) || bld.inBuilding(o.x, o.z, 2.2 * sc) || nearLandmark(o.x, o.z, 6)) continue;
            if (net.edgeDistance(o.x, o.z, true) < 0.9) continue;
            add(o.x, o.z, sc * (0.9 + hash2(ri * 7 + i, sg + 9) * 0.25), baseHeightAt(o.x, o.z) + Y_WALK);
          }
        }
      }
      if ((++steps & 7) === 0) yield;
    }
    yield;
    // ---------- semis des parcs, bois et jardins : treillis régulier perturbé, densité selon la classe de sol
    for (const S of [8.5, 13, 20, 21]) {
      let any = false; for (let c = 0; c < 16; c++) if (SOW[c] === S) any = true;
      if (!any) continue;
      for (let gx = Math.floor(ox / S); gx * S < ox + TILE; gx++) for (let gz = Math.floor(oz / S); gz * S < oz + TILE; gz++) {
        const jx = hash2(gx * 3 + 1, gz * 5 + (S | 0)), jz = hash2(gz * 7 + 2, gx * 11 + (S | 0));
        const x = (gx + 0.15 + jx * 0.7) * S, z = (gz + 0.15 + jz * 0.7) * S;
        if (x < ox || x >= ox + TILE || z < oz || z >= oz + TILE) continue;
        const cls = masks.classAt(x, z);
        if (SOW[cls] !== S || hash2(gx + 91, gz - 37) > KEEP[cls] * Q.treeDensity) continue;
        if (masks.nearWater(x, z, 5) || bld.inBuilding(x, z, 3) || nearLandmark(x, z, 12) || net.edgeDistance(x, z) < 3) continue;
        add(x, z, (cls === C_FOREST ? 0.8 : 0.75) + jx * 0.55, baseHeightAt(x, z));
      }
      yield;
    }
    const cnt = recs.length; if (!cnt) return null;
    // tampon source (matrices, couleurs, centres) indexé par rec.j ; les deux maillages dessinent des tampons compactés
    const srcM = new Float32Array(cnt * 16), srcC = new Float32Array(cnt * 3), pos = new Float32Array(cnt * 3);
    let cx = 0, cy = 0, cz = 0, x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let j = 0; j < cnt; j++) {
      const b = j * 7;
      dummy.position.set(A[b], A[b + 1], A[b + 2]); dummy.rotation.set(0, A[b + 3], 0); dummy.scale.set(A[b + 4], A[b + 4] * (0.92 + 0.16 * A[b + 6]), A[b + 4]); dummy.updateMatrix();
      dummy.matrix.toArray(srcM, j * 16);
      col3.setRGB(A[b + 5] * tint[0], A[b + 6] * tint[1], A[b + 5] * tint[2]).toArray(srcC, j * 3);
      const py = A[b + 1] + 6 * A[b + 4]; // mi-hauteur de l'arbre : point de mesure de la distance réelle
      pos[j * 3] = A[b]; pos[j * 3 + 1] = py; pos[j * 3 + 2] = A[b + 2];
      if (A[b] < x0) x0 = A[b]; if (A[b] > x1) x1 = A[b]; if (A[b + 2] < z0) z0 = A[b + 2]; if (A[b + 2] > z1) z1 = A[b + 2]; if (py < y0) y0 = py; if (py > y1) y1 = py;
      cx += A[b]; cy += A[b + 1]; cz += A[b + 2];
    }
    cx /= cnt; cy /= cnt; cz /= cnt; let r2 = 0;
    for (let j = 0; j < cnt; j++) r2 = Math.max(r2, (A[j * 7] - cx) ** 2 + (A[j * 7 + 1] - cy) ** 2 + (A[j * 7 + 2] - cz) ** 2);
    const sphere = new THREE.Sphere(new THREE.Vector3(cx, cy + 7, cz), Math.sqrt(r2) + 14);
    const near = new THREE.InstancedMesh(geoNear[variant], mat, cnt), far = new THREE.InstancedMesh(geoFar[variant], mat, cnt);
    for (const m of [near, far]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cnt * 3), 3); m.instanceColor.setUsage(THREE.DynamicDrawUsage);
      m.count = 0; m.boundingSphere = sphere; m.matrixAutoUpdate = false; m.receiveShadow = true; m.name = 'arbres'; m.visible = false; scene.add(m);
    }
    near.castShadow = Q.shadows; far.castShadow = false;
    const t = { near, far, sphere, col, recs, key, n: cnt, shapes: null, srcM, srcC, pos, flag: new Uint8Array(cnt), box: [x0, x1, z0, z1, y0, y1], state: 0, dirty: true, src: null };
    // même interface qu'un InstancedMesh pour damage.js, adossée au tampon source : toute écriture marque la tuile « à recopier »
    t.src = {
      setMatrixAt(j, m) { m.toArray(srcM, j * 16); },
      getMatrixAt(j, m) { m.fromArray(srcM, j * 16); },
      getColorAt(j, c) { c.fromArray(srcC, j * 3); },
      instanceMatrix: { set needsUpdate(v) { if (v) { t.dirty = true; anyDirty = true; } }, get needsUpdate() { return t.dirty; } },
    };
    for (const rec of recs) { rec.group = t; rec.tileRef = t; }
    anyDirty = true;
    loaded.set(key, t);
    return t;
  }
  return {
    mat, geoFar, geoNear, realTrees, loaded, buildTile,
    has: () => true,
    dispose(t) { if (!t) return; scene.remove(t.near); scene.remove(t.far); t.near.dispose(); t.far.dispose(); loaded.delete(t.key); },
    /** Instances dessinées à la dernière image dans chaque niveau de détail. */
    drawn: () => ({ near: nearDrawn, far: farDrawn }), debug,
    /** Force une recopie de toutes les tuiles à la prochaine image (mise au point). */
    invalidate() { for (const t of loaded.values()) t.dirty = true; anyDirty = true; },
    count() { let c = 0; for (const t of loaded.values()) c += t.n; return c; },
    /** Arbres écartés (houppier traversé par un ouvrage) depuis le démarrage. */
    underDeck: () => underDeck,
    update(cam) {
      // recopie : seulement quand la caméra a bougé de plus de 10 m (hauteur comprise) ou qu'une tuile est marquée
      const moved = Math.abs(cam.x - lcx) + Math.abs(cam.y - lcy) + Math.abs(cam.z - lcz) > 10, pass = moved || anyDirty;
      if (moved) { lcx = cam.x; lcy = cam.y; lcz = cam.z; }
      anyDirty = false; nearDrawn = 0; farDrawn = 0;
      for (const g of loaded.values()) {
        if (pass) {
          // la tuile croise-t-elle l'anneau proche ? distance 3D minimale de la caméra à la boîte de ses arbres
          const b = g.box, dx = cam.x < b[0] ? b[0] - cam.x : cam.x > b[1] ? cam.x - b[1] : 0, dz = cam.z < b[2] ? b[2] - cam.z : cam.z > b[3] ? cam.z - b[3] : 0, dy = cam.y < b[4] ? b[4] - cam.y : cam.y > b[5] ? cam.y - b[5] : 0;
          const mixed = debug.allNear ? Math.hypot(g.sphere.center.x - cam.x, g.sphere.center.z - cam.z) - g.sphere.radius < Q.treeNear : dx * dx + dy * dy + dz * dz < (R_OUT + 12) * (R_OUT + 12);
          if (mixed) { if (moved || g.dirty || g.state !== 2) refill(g, cam, true); }
          else if (g.dirty || g.state !== 1) refill(g, cam, false);
        }
        // coupure lointaine en distance HORIZONTALE (aucun arbre ne disparaît quand on monte)
        const vis = Math.hypot(g.sphere.center.x - cam.x, g.sphere.center.z - cam.z) - g.sphere.radius < Q.treeDist;
        g.near.visible = vis && g.near.count > 0;
        g.far.visible = vis && g.far.count > 0;
        if (vis) { nearDrawn += g.near.count; farDrawn += g.far.count; }
      }
    },
  };
}
