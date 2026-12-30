// Socle commun des deux moitiés du personnage (tête : head.js, hair.js ; corps : body.js) : os, couleurs, morphologie,
// proportions, raccord du cou. Fichier de contrat : ni le lot tête ni le lot corps ne le modifient seuls.
import { smooth, lerp } from './mesh.js';

// ------------------------------------------------------------------------------------------------ os
export const BONE = { H: 0, SP: 1, CH: 2, NK: 3, HD: 4, AL: 5, FL: 6, HL: 7, AR: 8, FR: 9, HR: 10, TL: 11, SL: 12, FTL: 13, TR: 14, SR: 15, FTR: 16, LID: 17, GL: 18, GR: 19 }; // GL, GR : les quatre doigts, à la jointure
export const NB = 20;
const { H, SP, CH, NK, HD, AL, FL, HL, AR, FR, HR, TL, SL, TR, SR } = BONE;
export const BONE_PARENT = [-1, H, SP, CH, NK, CH, AL, FL, CH, AR, FR, H, TL, SL, H, TR, SR, HD, HL, HR];
export const HIP_Y = 0.9, KNEE_Y = 0.5, ANKLE_Y = 0.08, SHOULDER_Y = 1.425, ELBOW_Y = 1.13, WRIST_Y = 0.865, KNUCKLE_Y = WRIST_Y - 0.088, HIPX = 0.09;
export const LID_Y = 1.6782;

export { TILE } from './layout.js';
// index de couleur (palette du personnage) : 0 à 17 remplis par character.js, à partir de 18 par palette.js
export const COL = { SKIN: 0, TOP: 1, BOTTOM: 2, SHOE: 3, HAIR: 4, BAG: 5, INNER: 6, DARK: 7, SOLE: 8, WHITE: 9, SCARF: 10, LEGS: 11, HAT: 12, BELT: 13, SKIN2: 14, METAL: 15, EYE: 16, BROW: 17,
  LIP: 18, HAIR2: 19, GEM: 20, GLASS: 21, TOP2: 22, SHOE2: 23, PALM: 24, SPARE: 25 };
export const NCOL = 26;

// ------------------------------------------------------------------------------------------------ outils
export const K = (rows, f) => rows.map((r) => { const o = {}; f.forEach((n, i) => { o[n] = r[i]; }); return o; });
export const bell = (y, c, s) => Math.exp(-((y - c) * (y - c)) / (s * s));
export const range = (a, b, step) => { const out = [], n = Math.max(1, Math.round((b - a) / step)); for (let i = 0; i <= n; i++) out.push(a + ((b - a) * i) / n); return out; };
export { smooth, lerp };

// ------------------------------------------------------------------------------------------------ proportions
/** Grossissement de la tête autour de l'os HD (character.js) : adulte ≈ 7 têtes de haut, enfant de 9 ans ≈ 5,7. */
export const HEAD_SCALE = 1.12;
/**
 * Mesures de référence (m, repère de repos : taille 1,78 m, tête AVANT grossissement, face vers −Z).
 * La tête respecte `head` et `skull` à 3 mm près : casques des pompiers, masques et bonnets des missions sont ajustés dessus.
 */
export const REF = {
  head: { chin: 1.541, top: 1.78, halfW: 0.076, front: -0.095, back: 0.106 },
  skull: { x: 0, y: 1.677, z: 0.008, r: 0.118 },                        // cheveux couverts par un casque : dans cette sphère, au-dessus de y = 1,69
  eye: { x: 0.0325, y: 1.669, halfW: 0.0165, halfH: 0.0085, iris: 0.0076 },
  brow: { y: 1.694, x0: 0.012, x1: 0.05 }, nose: { y: 1.634, halfW: 0.0155 }, mouth: { y: 1.603, halfW: 0.026 },
  ear: { y0: 1.632, y1: 1.69, z: 0.012, out: 0.013 }, hairline: 1.738,
  hand: { len: 0.19, palmW: 0.088, thick: 0.03 }, foot: { len: 0.28 },
};

/**
 * Morphologie quantifiée (elle entre dans les clés de cache, voir look-head.js et look-body.js) :
 * g 0 homme / 1 femme, c corpulence −1..1 par 0,5, kid 0 / 0,5 / 1 (1 = 6 ans), band 0 enfant, 1 jeune, 2 adulte, 3 âgé.
 */
export const quantBuild = (look) => Math.round(look.build / 0.5) * 0.5;
export const quantKid = (look) => Math.round((look.kid || 0) * 2) / 2;
export const ageBand = (age) => (age < 13 ? 0 : age < 30 ? 1 : age <= 60 ? 2 : 3);
export function morph(look) {
  const g = look.g, c = quantBuild(look), kid = quantKid(look), band = ageBand(look.age);
  return {
    g, c, kid, band, old: band === 3 ? 1 : 0, age: look.age,
    shx: 0.178 - 0.022 * g + 0.006 * c,                                  // abscisse de l'os de l'épaule (ne pas changer)
    arm: 1 - 0.14 * g * (1 - kid) + 0.11 * c - 0.12 * kid, leg: 1 + 0.12 * c - 0.1 * kid,
    neck: lerp(0.0525 - 0.011 * g, 0.037, kid) + 0.004 * c,
    jaw: lerp(1 - 0.07 * g, 0.95, kid) + 0.03 * Math.max(0, c),
  };
}
export function bonePositions(look) {
  const s = morph(look).shx;
  return [[0, 0.94, 0], [0, 1.06, 0], [0, 1.22, 0], [0, 1.49, 0.008], [0, 1.565, 0.004],
    [-s, SHOULDER_Y, 0], [-s - 0.008, ELBOW_Y, 0], [-s - 0.015, WRIST_Y, 0], [s, SHOULDER_Y, 0], [s + 0.008, ELBOW_Y, 0], [s + 0.015, WRIST_Y, 0],
    [-HIPX, HIP_Y, 0], [-HIPX, KNEE_Y, 0], [-HIPX, ANKLE_Y, 0.01], [HIPX, HIP_Y, 0], [HIPX, KNEE_Y, 0], [HIPX, ANKLE_Y, 0.01], [0, LID_Y, -0.08],
    [-s - 0.015, KNUCKLE_Y, 0], [s + 0.015, KNUCKLE_Y, 0]];
}

// ------------------------------------------------------------------------------------------------ cou : raccord tête / corps
/** Hauteur du raccord. Le corps construit la peau du cou en dessous, la tête au-dessus ; l'anneau NECK_Y est émis par les deux. */
export const NECK_Y = 1.5;
/** Colonnes du cou, des deux côtés du raccord : près / loin. */
export const neckSeg = (q) => (q ? 16 : 8);
/** Section du cou à la hauteur y (1,44 à 1,60) : évasée vers les trapèzes, avancée vers la mâchoire. */
export function neckRing(M, y, out = {}) {
  const r = M.neck, low = smooth(NECK_Y, 1.445, y), up = smooth(NECK_Y, 1.59, y);
  out.x = 0; out.y = y; out.n = 2;
  out.rx = r + 0.022 * low - 0.004 * up; out.rf = r - 0.001 + 0.004 * low - 0.006 * up; out.rb = r + 0.002 + 0.018 * low - 0.001 * up;
  out.z = 0.012 + 0.006 * low - 0.008 * up;
  return out;
}
/** Pondération du cou (à employer telle quelle des deux côtés). */
export const neckSkin = (x, y, z, S) => { if (y < NECK_Y) { S.b0 = NK; S.b1 = CH; S.w0 = smooth(1.45, NECK_Y, y); } else { S.b0 = HD; S.b1 = NK; S.w0 = smooth(NECK_Y, 1.58, y); } };
/** uv du cou dans TILE.SKIN. */
export const neckUV = (u, v, p, o) => { o[0] = u; o[1] = (p[1] - 1.44) / 0.17; };
/** Normales du raccord : calculées, identiques des deux côtés (chaque moitié est lissée séparément). */
export function sealNeck(part, M) {
  const r = neckRing(M, NECK_Y), P = part.position, N = part.normal, max = (r.rx + 0.004) ** 2;
  for (let i = 0; i < part.count; i++) {
    if (Math.abs(P[i * 3 + 1] - NECK_Y) > 1e-5 || part.part[i] !== COL.SKIN) continue;
    const x = P[i * 3], z = P[i * 3 + 2] - r.z, rz = z < 0 ? r.rf : r.rb;
    if (x * x + z * z > max) continue;
    const nx = x / (r.rx * r.rx), nz = z / (rz * rz), l = Math.hypot(nx, nz) || 1;
    N[i * 3] = nx / l; N[i * 3 + 1] = 0; N[i * 3 + 2] = nz / l;
  }
}
