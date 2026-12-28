// Atlas de textures partagé par tous les personnages (dessiné une seule fois sur canvas) :
//  - albedo « multiplicatif » en niveaux de gris/teintes (la couleur vient des sommets) + alpha (lunettes),
//  - normal map dérivée d'une carte de hauteur (trame des tissus, coutures, plis, mailles, mèches),
//  - rugosité par matière (peau, tissu, cuir, œil...).
import * as THREE from 'three';
import { ATLAS_W, ATLAS_H } from './layout.js';
import { TILE } from './rig.js';
import { createKit, rng } from './atlas-kit.js';
import { paintBody } from './atlas-body.js';
import { paintFaces, paintEyesHair, paintGlasses, SKIN_M } from './atlas-head.js';

let atlas = null;

let scale = 1;
/** Définition de l'atlas (1 = 2048 px, 0.5 en qualité basse). À appeler avant la première création de personnage. */
export function setAtlasScale(k) { if (!atlas) scale = k; }

export function getAtlas() {
  if (atlas) return atlas;
  const t0 = performance.now(), Q = scale, W = ATLAS_W * Q, Hh = ATLAS_H * Q;
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const cA = mk(W, Hh), cH = mk(W, Hh), cR = mk(W / 4, Hh / 4);
  const A = cA.getContext('2d'), Hc = cH.getContext('2d', { willReadFrequently: true }), R = cR.getContext('2d');
  A.scale(Q, Q); Hc.scale(Q, Q); R.scale(Q / 4, Q / 4);
  A.fillStyle = '#e8e8e8'; A.fillRect(0, 0, ATLAS_W, ATLAS_H);
  Hc.fillStyle = '#808080'; Hc.fillRect(0, 0, ATLAS_W, ATLAS_H);
  R.fillStyle = 'rgb(0,200,0)'; R.fillRect(0, 0, ATLAS_W, ATLAS_H);
  // un tirage par lot : retoucher la tête ne déplace pas un grain des tissus, et inversement
  const rnd = rng(1234), kit = createKit(A, Hc, R, rnd), kitHead = createKit(A, Hc, R, rng(4321));
  paintFaces(kitHead); paintEyesHair(kitHead); paintGlasses(kitHead);
  const { tile, speckle, shade } = kit;
  tile(TILE.SKIN, 0.66, SKIN_M, (a, h) => { speckle(a, h, 500, 0.02); for (let i = 0; i < 26; i++) shade(a, 20 + rnd() * 216, 20 + rnd() * 216, 12 + rnd() * 18, 12 + rnd() * 18, 'rgba(200,120,100,0.045)'); }, 1);
  paintBody(kit); // mains, tissus, chaussures, sacs
  kit.finishBody();

  // ------------------------------------------------------------------ normal map (Sobel sur la carte de hauteur)
  const t1 = performance.now();
  const src = Hc.getImageData(0, 0, W, Hh).data;
  const cN = mk(W, Hh), N = cN.getContext('2d'), img = N.createImageData(W, Hh), d = new Uint32Array(img.data.buffer);
  const STR = 2.2 / 255 * (Q < 1 ? 0.7 : 1), FLAT = 0xffff7f7f; // (petit-boutiste : a, b, v, r)
  for (let y = 0, o = 0; y < Hh; y++) {
    const ym = (Math.max(0, y - 1) * W) * 4, yp = (Math.min(Hh - 1, y + 1) * W) * 4, yc = y * W * 4;
    for (let x = 0; x < W; x++, o++) {
      const ix = src[yc + (x < W - 1 ? x + 1 : x) * 4] - src[yc + (x > 0 ? x - 1 : 0) * 4], iy = src[yp + x * 4] - src[ym + x * 4];
      if (ix === 0 && iy === 0) { d[o] = FLAT; continue; }
      const dx = ix * STR, dy = iy * STR, l = 127.5 / Math.sqrt(dx * dx + dy * dy + 1);
      d[o] = ((-dx * l + 127.5) | 0) | ((dy * l + 127.5) | 0) << 8 | ((l + 127.5) | 0) << 16 | 0xff000000;
    }
  }
  N.putImageData(img, 0, 0);

  const tex = (c, srgb) => { const t = new THREE.CanvasTexture(c); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 4; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; return t; };
  atlas = { map: tex(cA, true), normalMap: tex(cN, false), roughnessMap: tex(cR, false), canvases: { albedo: cA, normal: cN, rough: cR, height: cH }, ms: { draw: t1 - t0, normal: performance.now() - t1, total: performance.now() - t0 } };
  return atlas;
}
