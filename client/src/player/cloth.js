// Corps habillé, socle commun : silhouettes nues, coupes des vêtements, pondération du buste, tuiles propres au corps.
// Repère de repos (taille 1,78 m) : bras le long du corps, face vers −Z, pieds à y = 0.
import { sampleKeys, ringPoint, frontZ, smooth, lerp } from './mesh.js';
import { BONE, TILE, K, bell, morph as morphBase } from './rig.js';

const { H, SP, CH, NK, AL, AR, TL, TR } = BONE;
/** Tuiles du lot corps dans les cases libres de l'atlas. */
export const BT = { RIB: TILE.FREE1, STRIPE: TILE.FREE2, GRAPHIC: TILE.FREE3, CHECK: TILE.FREE4, JACKET: TILE.FREE5, JOG: TILE.FREE6 };
export const g2 = (dx, sx, dy, sy) => Math.exp(-(dx * dx) / (sx * sx) - (dy * dy) / (sy * sy));

// ------------------------------------------------------------------------------------------------ silhouette nue du buste
const TF5 = ['y', 'rx', 'rf', 'rb', 'n'];
const TORSO_M = K([[0.78, 0.15, 0.084, 0.1, 2.4], [0.86, 0.163, 0.091, 0.114, 2.4], [0.92, 0.162, 0.093, 0.113, 2.4], [0.98, 0.15, 0.094, 0.098, 2.3], [1.04, 0.14, 0.093, 0.088, 2.3], [1.1, 0.137, 0.094, 0.085, 2.3],
  [1.18, 0.143, 0.1, 0.091, 2.35], [1.26, 0.154, 0.108, 0.1, 2.4], [1.3, 0.159, 0.11, 0.104, 2.45], [1.36, 0.159, 0.107, 0.107, 2.5], [1.41, 0.162, 0.1, 0.105, 2.4]], TF5);
const TORSO_F = K([[0.78, 0.15, 0.084, 0.105, 2.4], [0.86, 0.168, 0.092, 0.121, 2.35], [0.92, 0.167, 0.093, 0.12, 2.35], [0.98, 0.15, 0.091, 0.103, 2.3], [1.04, 0.128, 0.086, 0.088, 2.25], [1.1, 0.116, 0.083, 0.081, 2.2],
  [1.18, 0.12, 0.088, 0.084, 2.25], [1.26, 0.128, 0.097, 0.09, 2.3], [1.3, 0.132, 0.099, 0.093, 2.35], [1.36, 0.136, 0.095, 0.096, 2.4], [1.41, 0.14, 0.088, 0.094, 2.3]], TF5);

export function morph(look) {
  const M = morphBase(look), { c, kid } = M, g = M.g * (1 - 0.75 * kid);
  M.f = g;
  M.torso = TORSO_M.map((m, i) => {
    const f = TORSO_F[i], w = bell(m.y, 1.06, 0.16), k = { y: m.y, rx: lerp(m.rx, f.rx, g), rf: lerp(m.rf, f.rf, g), rb: lerp(m.rb, f.rb, g), n: m.n };
    k.rx *= 1 + c * (0.07 + 0.13 * w) - kid * (0.1 - 0.08 * w);
    k.rf += Math.max(c, 0) * 0.066 * bell(m.y, 1.04, 0.15) + c * 0.007 + 0.012 * kid * bell(m.y, 1.0, 0.1) - 0.008 * kid * smooth(1.1, 1.3, m.y);
    k.rb += c * 0.011 - 0.012 * kid * bell(m.y, 0.88, 0.1);
    return k;
  });
  return M;
}

// ------------------------------------------------------------------------------------------------ coupes des hauts
// ease : aisance (m) ; fill : la taille est comblée (vêtement qui tombe droit) ; hem : bas ; rib : bord-côte ; drape : ampleur des ondulations du bas
export const TOPS = {
  tshirt: { tile: TILE.TSHIRT, sl: TILE.COTTON, ease: 0.007, fill: 0.45, hem: 0.905, collar: 'crew', drape: 0.6, slim: 1 },
  shirt: { tile: TILE.SHIRT, sl: TILE.COTTON, ease: 0.01, fill: 0.6, hem: 0.885, cuff: 0.008, collar: 'shirt', drape: 0.7, tail: 0.035 },
  pull: { tile: TILE.KNIT, sl: TILE.KNITS, ease: 0.014, fill: 0.7, hem: 0.9, cuff: 0.007, collar: 'crew', rib: 1 },
  hoodie: { tile: TILE.HOODIE, sl: TILE.COTTON, ease: 0.02, fill: 0.85, hem: 0.89, cuff: 0.008, collar: 'hood', rib: 1 },
  blouson: { tile: TILE.BLOUSON, sl: TILE.LEATHER, ease: 0.02, fill: 0.8, hem: 0.925, cuff: 0.008, collar: 'stand', rib: 1 },
  veste: { tile: TILE.SUIT, sl: TILE.WOOL, ease: 0.013, fill: 0.35, hem: 0.835, collar: 'lapel', pad: 0.007, drape: 0.2 },
  manteau: { tile: TILE.COAT, sl: TILE.WOOL, ease: 0.02, fill: 0.75, hem: 0.52, collar: 'lapel', pad: 0.005, drape: 0.8 },
  trench: { tile: TILE.COAT, sl: TILE.WOOL, ease: 0.018, fill: 0.2, hem: 0.5, collar: 'lapel', belt: 1, drape: 1.1, pad: 0.004 },
  doudoune: { tile: TILE.PUFFER, sl: TILE.PUFFER, ease: 0.036, fill: 1, hem: 0.89, cuff: 0.012, collar: 'puff', quilt: 0.0845 },
  robe: { tile: TILE.DRESS, sl: TILE.COTTON, ease: 0.006, fill: 0, hem: 0.56, collar: 'scoop', flare: 1, drape: 1 },
};
/** Coupe effective : modèle, ampleur (fit) et déclinaison (motif). */
export function garment(look, M) {
  const G = { ...TOPS[look.top] }, fit = look.fit ?? 1, motif = look.motif ?? 0;
  G.top = look.top; G.motif = motif; G.fit = fit; G.cover = true;
  if (look.top === 'tshirt' || look.top === 'pull' || look.top === 'hoodie' || look.top === 'shirt') {
    if (fit === 0) { G.ease *= 0.6; G.fill *= 0.4; G.hem += 0.012; } else if (fit === 2) { G.ease = G.ease * 1.3 + 0.007; G.fill = Math.min(1, G.fill * 1.5); G.hem -= 0.022; G.drop = 1; }
  } else if (fit === 2 && !G.flare) G.ease *= 1.15;
  if (look.top === 'tshirt') { if (motif === 1) G.tile = BT.STRIPE; if (motif === 3) G.print = 1; }
  if (look.top === 'hoodie' && motif === 3) G.print = 1;
  if (look.top === 'pull' && motif === 1) { G.tile = BT.STRIPE; }
  if (look.top === 'shirt' && motif === 1) { G.tile = BT.CHECK; G.sl = BT.CHECK; }
  if (look.top === 'blouson' && motif === 1) { G.jean = 1; G.tile = BT.JACKET; G.sl = TILE.DENIM; G.collar = 'shirt'; G.rib = 0; G.hem = 0.95; G.ease = 0.017; G.fill = 0.6; }
  G.open = (look.top === 'hoodie' && motif === 1) || (look.top === 'blouson' && !G.jean && fit === 2) || (look.top === 'doudoune' && fit === 2) || (G.jean && fit !== 0);
  // manches (et capuche) d'une autre couleur : raglan, teddy, bicolore
  G.sleeve2 = motif === 2 && (look.top === 'tshirt' || look.top === 'hoodie' || look.top === 'blouson' || look.top === 'pull');
  if (look.tucked) { G.hem = 1.02; G.tail = 0; G.drape = 0; G.tuck = 1; G.cover = false; G.ease = Math.min(G.ease, 0.013); G.fill *= 0.5; }
  if (look.top === 'robe' && look.g === 0) { G.hem = 0.9; G.flare = 0; }
  G.long = G.hem < 0.79; G.overSkirt = look.bottom === 'jupe' && !G.long;
  if (M.kid && G.long) G.hem += 0.05 * M.kid;
  return G;
}

/** Demi-ouverture du devant à la hauteur y (vêtement ouvert ou V des revers) ; −1 si le devant est fermé à cette hauteur. */
export function openHalf(G, y) {
  if (G.open) return 0.036 + 0.02 * smooth(1.1, G.hem, y) + 0.006 * smooth(1.32, 1.46, y);
  if (G.collar !== 'lapel') return -1;
  const oc = G.top === 'manteau' && G.fit === 2, y0 = oc ? 1.17 : lapelFoot(G);
  if (y < y0) return oc ? 0.024 + 0.02 * smooth(1.0, 0.6, y) : -1;
  return (oc ? 0.024 : 0.004) + 0.06 * Math.pow(Math.max(0, (y - y0) / (1.468 - y0)), 0.9);
}
/** Creux du V des revers. */
export const lapelFoot = (G) => (G.top === 'manteau' && G.fit === 2 ? G.hem + 0.01 : G.top === 'veste' ? 1.17 : G.belt ? 1.27 : 1.22);

const RG = {};
/** Section horizontale du vêtement à la hauteur y ≤ 1,41 (corps + aisance + tombé). */
export function garmentRing(M, G, y, out = {}) {
  sampleKeys(M.torso, Math.min(1.41, Math.max(y, G.long ? 0.92 : 0.78)), out);
  let e = G.ease;
  if (G.fill && y < 1.28 && y > 0.86) { // tombe droit de la poitrine aux hanches au lieu de marquer la taille
    const ch = sampleKeys(M.torso, 1.28, RG), f = G.fill * bell(y, 1.09, 0.12);
    out.rx = Math.max(out.rx, lerp(out.rx, ch.rx - 0.008, f)); out.rb = Math.max(out.rb, lerp(out.rb, ch.rb - 0.004, f)); out.rf = Math.max(out.rf, lerp(out.rf, ch.rf - 0.012, f));
  }
  if (G.long && y < 0.92) { // jupe, manteau : évasement progressif
    const d = 0.92 - y, fl = G.flare ? 0.2 : 0.085;
    out.rx += d * fl; out.rf += d * fl * 0.85 + 0.014 * Math.min(1, d / 0.1); out.rb += d * fl * 0.7; out.n = lerp(out.n, 2.15, Math.min(1, d / 0.2));
  }
  if (G.long && !G.flare) { const b = bell(y, 0.86, 0.13); out.rb += 0.013 * b; out.rx += 0.006 * b; } // le pantalon plié ne perce pas les pans
  if (G.cover && y < 1.08) e = Math.max(e, 0.022 * smooth(1.08, 1.02, y)); // toujours par-dessus la ceinture du pantalon
  if (G.tuck) e = lerp(0.001, e, smooth(G.hem, G.hem + 0.055, y)); // rentré dans le pantalon, blouse juste au-dessus
  if (G.overSkirt && y < 0.95) e += 0.004 + Math.max(0, 0.92 - y) * 0.24;
  if (G.rib) { const d = y - G.hem; e += 0.012 * bell(d, 0.075, 0.04) - (e - 0.016) * smooth(0.05, 0.035, d); } // blousant au-dessus du bord-côte
  if (G.quilt) { const t = (y - G.hem) / G.quilt; e += y < 1.42 ? 0.015 * Math.pow(Math.abs(Math.sin(Math.PI * t)), 0.6) - 0.009 : 0; }
  out.rx += e; out.rf += e; out.rb += e; out.y = y; out.x = 0; out.z = 0;
  return out;
}

// ------------------------------------------------------------------------------------------------ pondération
/** Part de la cuisse dans le mouvement, commune au bassin du pantalon et au bas des hauts (sinon l'un traverse l'autre). */
export const thighPart = (x, y, z = 0) => 0.62 * smooth(0.975, 0.845, y) * Math.min(1, 0.35 + Math.abs(x) / 0.08) * (1 - 0.6 * smooth(0.02, 0.1, z)); // au dos, le tissu reste sur le bassin
/** Buste : bassin → lombaires → poitrine, avec l'amorce des bras autour de l'emmanchure et celle du cou. */
export function torsoSkin(M, G) {
  const skirt = G && G.long;
  return (x, y, z, S) => {
    const ax = Math.abs(x);
    if (y < 0.985) {
      S.b0 = H; S.b1 = x < -1e-6 ? TL : TR;
      S.w0 = 1 - (skirt && y < 0.88 ? Math.max(thighPart(x, y, z), Math.min(z < 0 ? 0.99 : 0.94, 0.62 + (0.88 - y) * 1.6) * Math.min(1, 0.86 + ax / 0.14)) : thighPart(x, y, z));
      const k = 0.085, o = smooth(k, -k, ax); if (o) { S.b2 = S.b1 === TL ? TR : TL; S.w2 = (1 - S.w0) * o; } // le milieu du tissu est tendu entre les deux cuisses, il n'en suit pas une seule (ourlet droit au milieu du dos)
    } else if (y < 1.12) { S.b0 = SP; S.b1 = H; S.w0 = smooth(0.985, 1.12, y); }
    else if (y < 1.255) { S.b0 = CH; S.b1 = SP; S.w0 = smooth(1.12, 1.255, y); }
    else {
      S.b0 = CH; S.b1 = CH; S.w0 = 1;
      if (y > 1.462 && ax < 0.085) { S.b1 = NK; S.w0 = 1 - 0.55 * smooth(1.462, 1.53, y); }
      else if (ax > 0.07) { S.b1 = x < 0 ? AL : AR; S.w0 = 1 - 0.36 * smooth(M.shx - 0.085, M.shx - 0.012, ax) * smooth(1.255, 1.33, y); }
    }
  };
}

// ------------------------------------------------------------------------------------------------ poches
// Poche où entre la main (attitude « pockets »), côté droit. a, b : bouts de l'ouverture [u, part de la hauteur du haut, ou y si pant] ;
// depth : profondeur du sac de tissu ; lift : bâillement ; at : point de l'ouverture où passe le poignet ; nu : la main tourne vers le devant ; dir : sens de la main [vers le milieu du ventre, vers le bas, vers le corps] ; e, up : poignet au-dessus du tissu et de l'ouverture
const POCKETS = {
  pant: { a: [0.372, 0.942], b: [0.246, 0.894], pant: 1, depth: 0.047, lift: 0.021, dir: [-0.05, 1, 0.48], e: -0.002, up: 0.014, at: 0.53, nu: 0.01 }, // le pouce reste dehors, crocheté devant la poche
  hoodie: { a: [0.405, 0.35], b: [0.36, 0.09], side: 1, end: 0.5, drop: 0, lift: 0.025, dir: [0.7, 0.6, 0.4], e: -0.004, up: 0.03, at: 0.65, nu: 0.03 },
  blouson: { a: [0.4, 0.38], b: [0.355, 0.16], side: 1, end: 0.462, lift: 0.019, dir: [0.7, 0.6, 0.3], e: -0.004, up: 0.03, at: 0.65, nu: 0.03 },
  doudoune: { a: [0.39, 0.4], b: [0.35, 0.18], side: 1, end: 0.462, lift: 0.022, dir: [0.8, 0.6, 0.4], e: -0.004, up: 0.03, at: 0.45, nu: 0.03 },
  veste: { a: [0.42, 0.3], b: [0.325, 0.285], depth: 0.15, lift: 0.019, dir: [0.1, 1, 0.4], e: -0.004, up: 0.02, at: 0.65, nu: 0 },
  manteau: { a: [0.42, 0.47], b: [0.33, 0.45], depth: 0.16, lift: 0.021, dir: [0.05, 1, 0.45], e: -0.005, up: 0.02, at: 0.62, nu: 0.02 },
};
POCKETS.trench = POCKETS.manteau;
const HANDS = { bandouliere: [0, 1], tote: [1, 0] }, BOTH = [1, 1], PANT = { ease: 0.012, hem: 0.8 };
/** Poche de cette tenue (haut à poches, sinon pantalon), ou null (robe, jupe sous un tee-shirt) : la main y tient vraiment. hands : [gauche, droite], le côté du sac reste dehors. */
export function pocketOf(look) {
  if (look.attitude !== 'pockets') return null;
  const spec = POCKETS[look.top] || (look.top !== 'robe' && (look.bottom === 'jean' || look.bottom === 'pantalon' || look.bottom === 'short') ? POCKETS.pant : null);
  return spec && { ...spec, hands: HANDS[look.bag] || BOTH };
}
const PR = {};
/** Point de la poche : s le long de l'ouverture (0 en a, 1 en b), t profondeur en mètres (0 = ouverture). o reçoit x, y, z ; retourne u. */
export function pocketPoint(M, G, K, s, t, o) {
  const g = K.pant ? PANT : G, Y = (v) => (K.pant ? v : G.hem + v * (1.5 - G.hem));
  let u = lerp(K.a[0], K.b[0], s), y = lerp(Y(K.a[1]), Y(K.b[1]), s);
  if (K.side) { u += t * 1.15; y -= t * (K.drop ?? 0.12); } else y -= t;
  garmentRing(M, g, y, PR); ringPoint(PR, u, o);
  return u;
}
/** Profondeur du sac à l'abscisse s de l'ouverture : fond de niveau sous une ouverture inclinée, bord droit vers le milieu du devant (K.end). */
export const pocketDepth = (K, s) => (K.end ? (K.end - lerp(K.a[0], K.b[0], s)) / 1.15 : K.pant ? K.depth + (1 - s) * (K.a[1] - K.b[1]) : K.depth);
/** Main droite sur la bretelle du sac à dos (tracé dans bags.js), pose de repos : poignet W, doigts D vers le haut, dos de la main N. S : la bretelle. */
export function strapGrip(look) {
  const M = morph(look), G = garment(look, M), y = 1.335, S = [M.shx - 0.061, y, frontZ(garmentRing(M, G, y, PR), M.shx - 0.061)], D = [-0.27, 0.92, -0.28], N = [0.42, 0.29, -0.86];
  return { S, D, N, W: S.map((v, i) => v + N[i] * 0.045 - D[i] * 0.075) };
}
/** Normale horizontale du tissu, vers l'extérieur, à l'abscisse u de la hauteur y. */
export function clothNormal(M, G, K, u, y, o) {
  const a = [0, 0, 0], b = [0, 0, 0]; garmentRing(M, K.pant ? PANT : G, y, PR); ringPoint(PR, u - 0.02, a); ringPoint(PR, u + 0.02, b);
  const x = b[0] - a[0], z = b[2] - a[2], l = Math.hypot(x, z) || 1; o[0] = -z / l; o[1] = 0; o[2] = x / l; if (o[0] * a[0] + o[2] * a[2] < 0) { o[0] = -o[0]; o[2] = -o[2]; }
  return o;
}
/** Main droite dans la poche, pose de repos : poignet W, sens des doigts D, dos de la main N, part des lombaires w (gait.js la suit). */
export function pocketHand(look) {
  const K = pocketOf(look); if (!K) return null;
  const M = morph(look), G = garment(look, M), C = [0, 0, 0], N = [0, 0, 0], u = pocketPoint(M, G, K, K.at ?? 0.5, 0, C); clothNormal(M, G, K, u + (K.nu || 0), C[1], N);
  const [f, d, i] = K.dir, D = [N[2] * f - N[0] * i, -d, -N[0] * f - N[2] * i], l = Math.hypot(...D); for (let k = 0; k < 3; k++) D[k] /= l;
  const W = [0, 1, 2].map((k) => C[k] + N[k] * K.e - D[k] * K.up), m = N[0] * D[0] + N[2] * D[2]; for (let k = 0; k < 3; k++) N[k] -= m * D[k];
  const n = Math.hypot(...N); return { W, D, N: N.map((v) => v / n), w: C[1] < 0.985 ? 0 : smooth(0.985, 1.12, C[1]), hands: K.hands, pant: !!K.pant, t1: thighPart(W[0], W[1], W[2]), t2: thighPart(W[0], W[1] - 0.06, W[2]) };
}
