// Géométrie procédurale d'un personnage habillé : assemblage du corps vêtu et de la tête. Tout est construit en pose de repos
// (bras le long du corps, face vers −Z, pieds à y = 0, taille de référence 1,78 m) puis fusionné en un seul maillage skinné.
// Résultats mis en cache par « clé de forme ». Corps : cloth.js (silhouettes, coupes, pondération), torso.js (buste et manches
// d'une seule peau), collars.js (cols, capuches, écharpes), legs.js (bassin, jambes, jupes), hands.js, shoes.js, bags.js.
import { shapeKey, bodyKey, headKey } from './look.js';
import { BONE, TILE, COL, NECK_Y, bonePositions, neckRing, neckSeg, neckSkin, neckUV } from './rig.js';
import { makePart, joinParts, boundedCache } from './parts.js';
import { garment, morph, pocketOf, torsoSkin } from './cloth.js';
import { torsoGrid, emitTorso, buildSleeves, buildPockets } from './torso.js';
import { buildCollar } from './collars.js';
import { buildBottom } from './legs.js';
import { buildHands } from './hands.js';
import { buildShoes } from './shoes.js';
import { buildBag } from './bags.js';
import { buildHead } from './head.js';
import { buildHair } from './hair.js';
export { BONE, NB, BONE_PARENT, HIP_Y, KNEE_Y, ANKLE_Y, SHOULDER_Y, ELBOW_Y, WRIST_Y, HIPX, TILE, COL, bonePositions } from './rig.js';

const HEADS = boundedCache(160), BODIES = boundedCache(160), WHOLE = boundedCache(200);
/** Géométrie de base (tableaux typés partagés) pour une apparence ; lod = version éloignée. */
export function buildBody(look, lod) {
  const key = shapeKey(look, lod);
  const hit = WHOLE.get(key);
  if (hit) return hit;
  const M = morph(look), q = lod ? 0 : 1;
  const head = makePart(HEADS, headKey(look, lod), M, (mb) => { buildHead(mb, M, look, q); buildHair(mb, M, look, q); });
  const body = makePart(BODIES, bodyKey(look, lod), M, (mb) => buildClothedBody(mb, M, look, q));
  const base = joinParts(head, body);
  base.bonePos = bonePositions(look);
  base.key = key; base.tris = { head: head.index.length / 3, body: body.index.length / 3 };
  return WHOLE.set(key, base);
}

/** Corps habillé, sans la tête ni le haut du cou. */
function buildClothedBody(mb, M, look, q) {
  const G = garment(look, M), K = pocketOf(look); if (K && K.pant && !look.tucked) G.bunch = K.hands;
  const T = torsoGrid(M, G, q);
  emitTorso(mb, T);
  buildSleeves(mb, T, look, q);
  // peau du cou, sous le raccord NECK_Y (au-dessus : head.js)
  mb.tube((q ? [1.445, 1.463, 1.482, NECK_Y] : [1.445, NECK_Y]).map((y) => neckRing(M, y)), { seg: neckSeg(q), tile: TILE.SKIN, col: COL.SKIN, skin: neckSkin, uv: neckUV });
  if (G.collar === 'scoop') { // haut du buste nu dans le décolleté
    const Gs = { ...G, ease: 0.0005, collar: 'crew', pad: 0, tile: TILE.SKIN }, Ts = torsoGrid(M, Gs, q, { ys: q ? [1.27, 1.3] : [1.3] });
    emitTorso(mb, Ts, { col: COL.SKIN, tile: TILE.SKIN, open: true });
  }
  buildCollar(mb, T, look, q);
  buildHands(mb, M, q);
  buildBottom(mb, M, look, q);
  if (K && q) buildPockets(mb, M, G, K, K.pant ? { tile: look.bottom === 'jean' ? TILE.JEANHIP : TILE.CHINOHIP, col: COL.BOTTOM, skin: torsoSkin(M, null), v: (y) => (y - 0.8) / 0.23, plain: 1 } : { tile: G.tile, col: COL.TOP, skin: torsoSkin(M, G), v: (y) => (y - G.hem) / (1.5 - G.hem) });
  buildShoes(mb, look, q);
  if (look.bag !== 'none') buildBag(mb, T, look, q);
  if (look.attitude === 'phone' && q) mb.box(M.shx - 0.023, 0.757, -0.006, 0.0045, 0.07, 0.031, { tile: TILE.PLAIN, col: COL.DARK, skin: [BONE.HR], n: 6, seg: 6, xf: (p) => { p[0] += (p[1] - 0.757) * 0.32; } }); // couché sur les doigts repliés
}
