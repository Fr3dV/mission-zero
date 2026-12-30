// Tenues d'intervention posées sur un personnage déjà créé (traffic/secours.js) : bandes réfléchissantes et inscription dans le dos,
// taillées dans la peau même du personnage pour épouser la veste et plier avec elle ; casque de pompier à visière et bavolet.
// Un seul matériau et une image pour toutes les bandes, une géométrie par silhouette et par service (les équipages en ont peu).
import * as THREE from 'three';
import { BONE, REF, smooth, lerp } from './rig.js';

const ROWS = ['pompiers', 'vsav', 'police'], TEXT = { pompiers: 'POMPIERS', vsav: 'SECOURS', police: 'POLICE' };
// hauteurs (m, pose de repos) : poitrine et bras, taille et avant-bras, mollets ; l'inscription au-dessus de la bande de poitrine
const BANDS = { pompiers: [[1.2, 1.238], [1.02, 1.055], [0.3, 0.34]], vsav: [[1.2, 1.238], [0.3, 0.34]], police: [[1.2, 1.222]] };
const LABEL = { y0: 1.262, y1: 1.334, half: 0.142 };
const LIFT = 0.0045; // m au-dessus du tissu
let bandMat = null, helmetGeo = null, helmetMat = null;
const CUT = new Map();

/** Image : trois inscriptions (une par ligne) et, en bas, le jaune et le blanc des bandes. */
function bandMaterial() {
  if (bandMat) return bandMat;
  const c = document.createElement('canvas'); c.width = 512; c.height = 512;
  const g = c.getContext('2d'); g.textAlign = 'center'; g.textBaseline = 'middle';
  ROWS.forEach((k, i) => { // (fond de la couleur de l'encre : pas de liseré sombre au loin)
    g.fillStyle = k === 'police' ? 'rgba(238,242,246,0.01)' : 'rgba(232,240,90,0.01)'; g.fillRect(0, i * 128, 512, 128);
    g.fillStyle = k === 'police' ? '#eef2f6' : '#e8f05a'; g.font = '800 104px "Helvetica Neue", Arial, sans-serif'; g.fillText(TEXT[k], 256, i * 128 + 68, 492);
  });
  g.fillStyle = '#e8f05a'; g.fillRect(0, 384, 256, 128); g.fillStyle = '#e4e9ee'; g.fillRect(256, 384, 256, 128);
  g.fillStyle = '#d9dee3'; g.fillRect(0, 428, 256, 40);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  bandMat = new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: '#ffffff', emissiveIntensity: 0.12, roughness: 0.5, metalness: 0, alphaTest: 0.5, side: THREE.DoubleSide });
  bandMat.name = 'tenue';
  return bandMat;
}

/** Garde la part du polygone où f ≥ 0 (f affine en x, y). Sommet : { p, n, w: Map(os → poids) }. */
function clip(poly, f) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], fa = f(a.p), fb = f(b.p);
    if (fa >= 0) out.push(a);
    if ((fa >= 0) !== (fb >= 0)) {
      const t = fa / (fa - fb), w = new Map();
      for (const [k, v] of a.w) w.set(k, v * (1 - t));
      for (const [k, v] of b.w) w.set(k, (w.get(k) || 0) + v * t);
      out.push({ p: a.p.map((v, k) => lerp(v, b.p[k], t)), n: a.n.map((v, k) => lerp(v, b.n[k], t)), w });
    }
  }
  return out;
}
/** Bandes et inscription découpées dans une géométrie de personnage. */
export function cutBands(src, kind) {
  const A = src.attributes, P = A.position, N = A.normal, I = A.skinIndex, W = A.skinWeight, ix = src.index.array, row = ROWS.indexOf(kind);
  const pos = [], nor = [], uv = [], si = [], sw = [];
  const vert = (i) => { const w = new Map(); for (let k = 0; k < 4; k++) { const v = W.getComponent(i, k); if (v > 0) w.set(I.getComponent(i, k), v); } return { p: [P.getX(i), P.getY(i), P.getZ(i)], n: [N.getX(i), N.getY(i), N.getZ(i)], w }; };
  const put = (poly, uvOf, d) => {
    for (let k = 1; k + 1 < poly.length; k++) for (const v of [poly[0], poly[k], poly[k + 1]]) {
      for (let q = 0; q < 3; q++) { pos.push(v.p[q] + v.n[q] * d); nor.push(v.n[q]); }
      uv.push(...uvOf(v.p));
      const w = [...v.w].sort((a, b) => b[1] - a[1]).slice(0, 4), s = w.reduce((a, b) => a + b[1], 0); while (w.length < 4) w.push([0, 0]);
      for (const [b, x] of w) { si.push(b); sw.push(x / s); }
    }
  };
  const { y0, y1, half } = LABEL, trunk = (i) => { const b = I.getX(i); return b === BONE.CH || b === BONE.SP || b === BONE.H; };
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t], b = ix[t + 1], c = ix[t + 2], lo = Math.min(P.getY(a), P.getY(b), P.getY(c)), hi = Math.max(P.getY(a), P.getY(b), P.getY(c));
    if (lo > 1.4) continue;
    for (const [b0, b1] of BANDS[kind]) {
      if (hi <= b0 || lo >= b1) continue;
      const u = kind === 'police' ? 0.75 : 0.25;
      put(clip(clip([vert(a), vert(b), vert(c)], (p) => p[1] - b0), (p) => b1 - p[1]), (p) => [u, 0.03 + 0.19 * (p[1] - b0) / (b1 - b0)], LIFT);
    }
    if (hi > y0 && lo < y1 && Math.min(P.getZ(a), P.getZ(b), P.getZ(c)) > 0.02 && trunk(a) && trunk(b) && trunk(c)) {
      let poly = [vert(a), vert(b), vert(c)];
      for (const f of [(p) => p[1] - y0, (p) => y1 - p[1], (p) => p[0] + half, (p) => half - p[0]]) poly = clip(poly, f);
      // vu de dos, +X est à droite : l'inscription se lit dans le sens des x croissants
      put(poly, (p) => [(p[0] + half) / (2 * half), 1 - (row + 1 - lerp(0.07, 0.95, (p[1] - y0) / (y1 - y0))) * 0.25], LIFT);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  return g;
}

/** Casque de pompier (repère de l'os de la tête) : coque argentée relevée sur le front, arête, visière dorée, bavolet. */
function buildHelmet() {
  const base = 1.565, C = { y: REF.skull.y - base, z: REF.skull.z }, R = [0.1195, 0.126, 0.13], pos = [], col = [], idx = [], c = new THREE.Color();
  // bord : au-dessus des sourcils devant, à mi-oreille sur les côtés, sur la nuque derrière (a : 0 devant, π derrière)
  const rim = (a) => { const d = Math.abs(a) * 180 / Math.PI; return lerp(lerp(REF.brow.y + 0.0185 - base, 0.09, smooth(42, 82, d)), 0.05, smooth(95, 150, d)); };
  const at = (a, y, out = 0) => { const h = Math.max(0, y - C.y) / R[1], r = Math.sqrt(Math.max(0, 1 - h * h)), f = y < C.y ? (C.y - y) * 0.08 : 0; return [Math.sin(a) * (R[0] * r + f + out), y + out * h, C.z - Math.cos(a) * (R[2] * r + f + out)]; };
  const net = (n, rows, hex, a0, a1, fn, flip) => {
    const b = pos.length / 3; c.set(hex);
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= n; i++) { pos.push(...fn(lerp(a0, a1, i / n), j / rows)); col.push(c.r, c.g, c.b); }
    for (let j = 0; j < rows; j++) for (let i = 0; i < n; i++) { const p = b + j * (n + 1) + i, q = p + n + 1; if (flip) idx.push(p, q, p + 1, p + 1, q, q + 1); else idx.push(p, p + 1, q, p + 1, q + 1, q); }
  };
  const PI = Math.PI, top = C.y + R[1];
  net(28, 9, '#dde2e7', -PI, PI, (a, t) => at(a, lerp(rim(a), top, Math.sin(t * PI / 2))), true);
  net(28, 1, '#aeb5bc', -PI, PI, (a, t) => at(a, rim(a) - 0.001 + 0.006 * t, lerp(0.0015, 0.005, t)), true);            // jonc du bord
  net(28, 1, '#1a1c20', -PI, PI, (a, t) => at(a, rim(a) + 0.016 * t, -0.038 * t));                                       // intérieur, vu par-dessous
  net(18, 3, '#c99a3a', -1.15, 1.15, (a, t) => { const e = 1 - smooth(0.85, 1.15, Math.abs(a)); return at(a, rim(a) + 0.004 + (0.012 + 0.043 * e) * t, 0.0055 * Math.sin(PI * lerp(0.12, 0.88, t)) + 0.002); }, true); // visière relevée
  net(3, 14, '#c9cfd5', -0.011, 0.011, (x, t) => { const w = lerp(-1.02, 1.3, t), k = Math.abs(x) > 0.008 ? 0 : 0.0085 * Math.sin(PI * Math.min(1, 0.12 + 0.88 * Math.sin(PI * t))) + 0.004; return [x, C.y + Math.cos(w) * (R[1] + k), C.z + Math.sin(w) * (R[2] + k)]; }); // arête
  net(16, 3, '#262b38', PI * 0.5, PI * 1.5, (a, t) => { const e = Math.sin((a / PI - 0.5) * PI), y = lerp(rim(a > PI ? 2 * PI - a : a) + 0.01, lerp(0.066, 0.002, smooth(0, 0.7, e)), t); return at(a, y, lerp(-0.004, -0.009, t)); });                 // bavolet
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** Habille un personnage de player/character.js. kind : 'pompiers' (casque compris) | 'vsav' | 'police' ; key : sa graine (une découpe par graine). */
export function dressUniform(ch, kind, key) {
  let skin = null; ch.group.traverse((o) => { if (o.isSkinnedMesh && !skin) skin = o; });
  if (!skin || !BANDS[kind]) return;
  const k = kind + '|' + key; let g = CUT.get(k);
  if (!g) { if (CUT.size >= 24) { for (const q of CUT.values()) q.dispose(); CUT.clear(); } CUT.set(k, g = cutBands(skin.geometry, kind)); }
  const m = new THREE.SkinnedMesh(g, bandMaterial());
  m.name = 'tenue:' + kind; m.castShadow = m.receiveShadow = false; m.boundingSphere = skin.boundingSphere; m.boundingBox = skin.boundingBox;
  skin.parent.add(m); m.bind(skin.skeleton, skin.bindMatrix);
  if (kind !== 'pompiers') return;
  if (!helmetGeo) { helmetGeo = buildHelmet(); helmetMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.35, side: THREE.DoubleSide }); }
  const h = new THREE.Mesh(helmetGeo, helmetMat); h.name = 'casque'; h.castShadow = h.receiveShadow = false;
  ch.bones[BONE.HD].add(h);
}
