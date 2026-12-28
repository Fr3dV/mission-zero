// Plan de l'atlas des personnages : numéros de tuiles et rectangles (pixels, origine en haut à gauche).
// Moitié haute (y < 1024) : 32 cases de 256 px, lot CORPS (sauf BRAID et GLASSES). Moitié basse : lot TÊTE.
// Toute tuile se peint et se lit en coordonnées locales 0..1 : agrandir un rectangle ne change ni le dessin ni les uv.
export const TILE = {
  // --- corps (cases 256 px ; FREE* : libres pour le lot corps)
  SKIN: 0, FREE1: 1, FREE2: 2, HAND: 3, FREE3: 4, COTTON: 6, TSHIRT: 7,
  SHIRT: 8, KNIT: 9, HOODIE: 10, BLOUSON: 11, COAT: 12, PUFFER: 13, DENIM: 14, JEANHIP: 15,
  CHINO: 16, CHINOHIP: 17, KNITS: 18, WOOL: 19, LEATHER: 20, SNEAKER: 21, RUBBER: 22,
  DRESS: 24, BAG: 25, SCARF: 26, PLAIN: 27, FREE4: 28, FREE5: 29, SUIT: 30, FREE6: 31,
  // --- tête
  BRAID: 5, GLASSES: 23,
  FACE_M: 32, FACE_F: 33, FACE_MO: 34, FACE_FO: 35, FACE_K: 36, HAIR: 37, HAIRC: 38, EYES: 39, BROW: 40, STUBBLE: 41,
  // --- main de la version éloignée (moitié droite de la case de PLAIN)
  HANDFAR: 42,
  // --- dessus des chaussures de cuir (trois quarts bas de la case de RUBBER)
  SHOE: 43,
};
export const ATLAS_W = 2048, ATLAS_H = 2048, NTILE = 44;
/** Tuiles peintes « au pixel exact » : ce qui est dessiné en (u, v) est lu en (u, v) — toutes, sauf deux du lot tête, dessinées bord à bord. */
export const isExact = (i) => i !== TILE.BRAID && i !== TILE.GLASSES;
const PAD = 5.12; // px : marge contre les fuites entre tuiles voisines (mipmaps)
export const RECT = [];
for (let i = 0; i < 32; i++) RECT[i] = [(i % 8) * 256, Math.floor(i / 8) * 256, 256, 256];
RECT[TILE.PLAIN] = [768, 768, 128, 256]; RECT[TILE.HANDFAR] = [896, 768, 128, 256];
RECT[TILE.RUBBER] = [1536, 512, 256, 64]; RECT[TILE.SHOE] = [1536, 576, 256, 192];
const H = (i, x, y, w, h) => { RECT[i] = [x, 1024 + y, w, h]; };
H(TILE.FACE_M, 0, 0, 512, 512); H(TILE.FACE_F, 512, 0, 512, 512); H(TILE.FACE_MO, 1024, 0, 512, 512); H(TILE.FACE_FO, 1536, 0, 512, 512);
H(TILE.FACE_K, 0, 512, 512, 512); H(TILE.HAIR, 512, 512, 512, 512); H(TILE.HAIRC, 1024, 512, 512, 512);
H(TILE.EYES, 1536, 512, 512, 256); H(TILE.BROW, 1536, 768, 256, 256); H(TILE.STUBBLE, 1792, 768, 256, 256);

/** Rectangle utile (marge retirée) : [x, y, w, h] en pixels. */
export const inner = (i) => { const r = RECT[i]; return [r[0] + PAD, r[1] + PAD, r[2] - 2 * PAD, r[3] - 2 * PAD]; };
const U0 = [], US = [], V0 = [], VS = [];
for (let i = 0; i < NTILE; i++) { const [x, y, w, h] = inner(i); U0[i] = x / ATLAS_W; US[i] = w / ATLAS_W; V0[i] = 1 - (y + h) / ATLAS_H; VS[i] = h / ATLAS_H; }
/** Coordonnées d'atlas pour la tuile `tile` (u, v locaux 0..1 ; v = 0 en bas de la tuile). */
export function atlasU(tile, u) { return U0[tile] + (u < 0 ? 0 : u > 1 ? 1 : u) * US[tile]; }
export function atlasV(tile, v) { return V0[tile] + (v < 0 ? 0 : v > 1 ? 1 : v) * VS[tile]; }
