// Masque du sol : dit au shader du sol quelle matière afficher en chaque point (pelouse, allée, place, champ, parking…)
// et où le sol est évidé (fleuve, canal, tranchée routière). Sert aussi aux requêtes CPU (isWater, isGrass, isPark…).
//
// Deux modes, choisis par le profil de la ville :
//  - 'legacy'  (Paris) : UNE texture canvas pour toute la ville. R = eau, G = parc, B = minéral
//                        (G seul = pelouse, G+B = allée stabilisée, B seul = place pavée).
//  - 'classes' (grandes villes) : R = couverture « évidé », G = indice de classe de sol (voir CLASSES). Une carte
//                        grossière pour toute la ville (lointain + requêtes CPU) et des cartes fines par tuile,
//                        rastérisées à la demande près du joueur (rien de global en haute résolution).
// La question « est-ce de l'eau ? » est toujours analytique (point dans polygone indexé par bandes) : exacte et
// indépendante de la résolution des textures.
import { polyBBox, polyArea, mulberry32, TILE, tileKey } from './util.js';

// Classes de sol du mode 'classes' : [couche de texture, teinte r,g,b, rugosité]. L'ordre est celui de l'indice G.
export const CLASSES = [
  [1, 0.90, 0.90, 0.90, 0.86], //  0 sol urbain (trottoir)
  [3, 1.00, 1.00, 1.00, 1.00], //  1 pelouse, parc
  [4, 1.00, 1.00, 1.00, 1.00], //  2 stabilisé, allée
  [2, 1.00, 1.00, 1.00, 0.72], //  3 pavés, zone piétonne
  [3, 0.52, 0.62, 0.44, 1.00], //  4 sous-bois
  [3, 1.30, 1.16, 0.70, 1.00], //  5 champ
  [0, 1.00, 1.00, 1.00, 0.88], //  6 parking (bitume)
  [3, 0.80, 1.22, 0.78, 1.00], //  7 terrain de sport
  [4, 0.78, 0.78, 0.78, 1.00], //  8 cimetière
  [4, 0.52, 0.47, 0.44, 1.00], //  9 ballast ferroviaire
  [0, 0.82, 0.82, 0.86, 0.85], // 10 piste d'aéroport
  [7, 0.70, 0.70, 0.68, 0.80], // 11 tarmac, voie de circulation (béton)
  [3, 0.95, 1.02, 0.82, 1.00], // 12 jardins de zone pavillonnaire
  [4, 0.68, 0.58, 0.44, 1.00], // 13 chantier, terre
  [0, 1.22, 1.22, 1.22, 0.88], // 14 cour d'activité, zone commerciale
  [0, 1.00, 1.00, 1.00, 0.88], // 15 chaussée vue de loin
];
export const C_BASE = 0, C_GRASS = 1, C_GRAVEL = 2, C_PAVE = 3, C_FOREST = 4, C_FIELD = 5, C_PARKING = 6, C_PITCH = 7, C_GARDEN = 12, C_ROADFAR = 15;
/** Classe du sol hors des données (au-delà de l'emprise) : terrain neutre, pas du trottoir. */
export const C_OUTSIDE = C_GARDEN, C_OUTSIDE2 = 13; // herbe ternie, plaques de terre
/** Classes sur lesquelles une allée (footway) peut être peinte en stabilisé : herbe, sous-bois, champ, jardins. */
export const PATH_OVER = new Uint8Array(256); for (const c of [C_GRASS, C_FOREST, C_FIELD, C_GARDEN]) PATH_OVER[c] = 1;
const KIND_CLASS = { pedestrian: 3, cobble: 3, gravel: 2, grass: 1, forest: 4, farmland: 5, industrial: 14, commercial: 14, residential: 12, parking: 6, pitch: 7, cemetery: 8, runway: 10, taxiway: 11, apron: 11, railway: 9, construction: 13 };
const KIND_PRIO = { farmland: 0, residential: 1, industrial: 2, commercial: 2, forest: 3, grass: 4, cemetery: 5, railway: 5, construction: 5, parking: 6, pitch: 7, apron: 8, taxiway: 9, runway: 10, gravel: 11, pedestrian: 12, cobble: 12 };

/** Ensemble de polygones avec test « point dedans » rapide (arêtes rangées par bandes de z). */
export class PolySet {
  constructor(band = 32) { this.band = band; this.rows = new Map(); this.n = 0; this.x0 = Infinity; this.x1 = -Infinity; this.z0 = Infinity; this.z1 = -Infinity; this.polys = []; }
  add(poly) {
    if (!poly || poly.length < 3) return;
    const id = this.n++; this.polys.push(poly);
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const ax = poly[j][0], az = poly[j][1], bx = poly[i][0], bz = poly[i][1];
      if (ax < this.x0) this.x0 = ax; if (ax > this.x1) this.x1 = ax; if (az < this.z0) this.z0 = az; if (az > this.z1) this.z1 = az;
      if (az === bz) continue;
      for (let r = Math.floor(Math.min(az, bz) / this.band), r1 = Math.floor(Math.max(az, bz) / this.band); r <= r1; r++) { let a = this.rows.get(r); if (!a) this.rows.set(r, (a = [])); a.push(id, ax, az, bx, bz); }
    }
  }
  /** À appeler après le dernier add : fige les bandes en tableaux typés. */
  freeze() { for (const [k, a] of this.rows) this.rows.set(k, Float32Array.from(a)); return this; }
  contains(x, z) {
    if (x < this.x0 || x > this.x1 || z < this.z0 || z > this.z1) return false;
    const a = this.rows.get(Math.floor(z / this.band)); if (!a) return false;
    let cur = -1, odd = false;
    for (let i = 0; i < a.length; i += 5) {
      if (a[i] !== cur) { if (odd) return true; cur = a[i]; }
      const az = a[i + 2], bz = a[i + 4];
      if ((az > z) !== (bz > z) && x < ((a[i + 3] - a[i + 1]) * (z - az)) / (bz - az) + a[i + 1]) odd = !odd;
    }
    return odd;
  }
}

/**
 * Remplissage par balayage d'un polygone (coordonnées déjà en pixels, tableau plat) dans une carte d'octets S×S.
 * only (facultatif) : table indexée par la valeur courante d'un pixel ; le pixel n'est repeint que si only[v] est vrai.
 * own, id (facultatifs, sans only) : carte des « propriétaires » S×S ; chaque pixel peint reçoit id (numéro de peinture
 * croissant) : la valeur d'un pixel est toujours celle de son propriétaire. Retourne le nombre de pixels peints.
 */
export function fillPoly(buf, S, px, n, value, only = null, own = null, id = 0) {
  let changed = 0;
  let y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) { const y = px[i * 2 + 1]; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const ya = Math.max(0, Math.ceil(y0 - 0.5)), yb = Math.min(S - 1, Math.floor(y1 - 0.5));
  if (ya > yb) return 0;
  const xs = fillPoly.xs;
  // table des arêtes par ligne de départ (arête j : du sommet j au suivant) puis liste des arêtes actives : chaque ligne
  // ne parcourt que les arêtes qui la croisent (pas tous les sommets : polygones de centaines de sommets)
  let T = fillPoly.t;
  if (T.head.length < S || T.nxt.length < n) T = fillPoly.t = { head: new Int32Array(Math.max(S, T.head.length)), nxt: new Int32Array(Math.max(n, T.nxt.length)), act: new Int32Array(Math.max(n, T.nxt.length)) };
  const head = T.head, nxt = T.nxt, act = T.act;
  head.fill(-1, ya, yb + 1);
  for (let j = 0; j < n; j++) {
    const i = j + 1 === n ? 0 : j + 1, ay = px[j * 2 + 1], by = px[i * 2 + 1]; if (ay === by) continue;
    let rs = Math.ceil((ay < by ? ay : by) - 0.5) - 1; if (rs > yb) continue; if (rs < ya) rs = ya; // (une ligne d'avance : le test exact est fait ligne par ligne)
    nxt[j] = head[rs]; head[rs] = j;
  }
  let na = 0;
  for (let y = ya; y <= yb; y++) {
    for (let e = head[y]; e >= 0; e = nxt[e]) act[na++] = e;
    const yc = y + 0.5; let m = 0;
    for (let q = 0; q < na;) {
      const j = act[q], i = j + 1 === n ? 0 : j + 1, ay = px[j * 2 + 1], by = px[i * 2 + 1];
      if ((ay > by ? ay : by) <= yc) { act[q] = act[--na]; continue; } // arête finie (les lignes suivantes sont plus bas)
      if ((ay > yc) !== (by > yc)) xs[m++] = px[j * 2] + ((px[i * 2] - px[j * 2]) * (yc - ay)) / (by - ay);
      q++;
    }
    if (m < 2) continue;
    // tri par insertion (peu de croisements par ligne)
    for (let i = 1; i < m; i++) { const v = xs[i]; let k = i - 1; while (k >= 0 && xs[k] > v) { xs[k + 1] = xs[k]; k--; } xs[k + 1] = v; }
    for (let i = 0; i + 1 < m; i += 2) {
      const xa = Math.max(0, Math.ceil(xs[i] - 0.5)), xb = Math.min(S - 1, Math.floor(xs[i + 1] - 0.5));
      if (xb < xa) continue;
      if (!only) { buf.fill(value, y * S + xa, y * S + xb + 1); if (own) own.fill(id, y * S + xa, y * S + xb + 1); changed += xb - xa + 1; }
      else for (let o = y * S + xa, e = y * S + xb; o <= e; o++) if (only[buf[o]]) buf[o] = value;
    }
  }
  return changed;
}
fillPoly.xs = new Float64Array(4096);
fillPoly.t = { head: new Int32Array(0), nxt: new Int32Array(0), act: new Int32Array(0) };

/** Codage de la surcouche des cartes fines (canal B) : distance au bord de la voie la plus proche, en mètres. */
export const OV_SCALE = 16, OV_ZERO = 128;
/**
 * Champ de distance d'une polyligne de demi-largeur hw dans une carte S×S (texel = 1/k m, origine ox, oz) : pour chaque
 * texel à moins de hw + reach du tracé, dist(centre du texel, tracé) - hw codée OV_ZERO + d·OV_SCALE ; garde la plus
 * petite dans out[o·4 + 2] et la classe correspondante dans out[o·4 + 3] (texture RGBA : B et A). Le filtrage bilinéaire
 * de ce champ donne des bords droits et lisses (pas d'escalier de texels). only/under : la voie n'est posée que sur les
 * texels dont la classe de dessous (under[o]) est permise.
 */
export function sdfLine(out, S, pts, hw, ox, oz, k, cls, reach, only = null, under = null) {
  const R = hw + reach, tex = 1 / k;
  for (let i = 0; i + 1 < pts.length; i++) {
    const ax = pts[i][0], az = pts[i][1], bx = pts[i + 1][0], bz = pts[i + 1][1];
    const vx = bx - ax, vz = bz - az, L2 = vx * vx + vz * vz; if (L2 < 1e-4) continue;
    const L = Math.sqrt(L2), dx = vx / L, dz = vz / L;
    const j0 = Math.max(0, Math.floor((Math.min(az, bz) - R - oz) * k)), j1 = Math.min(S - 1, Math.floor((Math.max(az, bz) + R - oz) * k));
    const bx0 = Math.min(ax, bx) - R, bx1 = Math.max(ax, bx) + R;
    for (let j = j0; j <= j1; j++) {
      const zc = oz + (j + 0.5) * tex;
      let xa = bx0, xb = bx1;
      if (Math.abs(dz) > 1e-6) { const xl = ax + ((zc - az) * dx) / dz, hr = R / Math.abs(dz); if (xl - hr > xa) xa = xl - hr; if (xl + hr < xb) xb = xl + hr; }
      const i0 = Math.max(0, Math.floor((xa - ox) * k)), i1 = Math.min(S - 1, Math.floor((xb - ox) * k));
      for (let ii = i0, o = j * S + i0; ii <= i1; ii++, o++) {
        if (only && !only[under[o]]) continue;
        const px = ox + (ii + 0.5) * tex - ax, pz = zc - az;
        let t = (px * vx + pz * vz) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = px - vx * t, ez = pz - vz * t, d = Math.sqrt(ex * ex + ez * ez) - hw;
        if (d > reach) continue;
        let v = Math.round(OV_ZERO + d * OV_SCALE); if (v < 0) v = 0;
        const q = o * 4 + 2; if (v < out[q]) { out[q] = v; out[q + 1] = cls; }
      }
    }
  }
}

/** Codage du champ de distance aux bords de classes (texture R8 des cartes fines) : d (texels) · EDGE_SCALE, 255 = loin. */
export const EDGE_SCALE = 100, EDGE_R = 1.42;
const NB8 = [1, 0, -1, 0, 0, 1, 0, -1, 1, 1, 1, -1, -1, 1, -1, -1];
// EQ2[v] : carré de la plus petite distance (texels) codée v ou plus (comparaison sans racine) ; NBO[k] : décalage du voisin k
const EQ2 = new Float64Array(256); for (let v = 1; v < 256; v++) EQ2[v] = ((v - 0.5) / EDGE_SCALE) ** 2; EQ2[0] = -1;
/**
 * Champ de distance aux bords de classes d'une carte de classes S×S (cls, déjà peinte) : pour chaque arête du polygone
 * px (coordonnées en texels, tableau plat de n sommets, fermé), les texels à moins de EDGE_R texel de l'arête reçoivent
 * la distance (centre du texel → arête) si l'arête est un VRAI bord : elle sépare le centre du texel de celui d'un
 * voisin (8-connexité) de classe différente. Une arête recouverte par un polygone peint après (même classe des deux
 * côtés) est donc ignorée. E (Uint8Array S×S, 255 au départ) garde la plus petite distance, codée d · EDGE_SCALE.
 * Le shader interpole ce champ, signé par classe, entre les 4 texels voisins : le bord suit l'arête du polygone (droit,
 * lisse) au lieu de l'escalier des texels.
 * own, id (facultatifs) : carte des propriétaires (fillPoly) et numéro de peinture du polygone. Entre deux texels de
 * classes différentes, le bord réel est celui du dernier peint des deux propriétaires (l'autre texel est forcément hors
 * de lui) : l'arête n'est retenue que si ce polygone est le sien (pas le bord d'un parc caché sous une chaussée peinte
 * par-dessus, à moins d'un texel du bord de la chaussée). R : au plus √2 utile (le bord coupe le segment vers le voisin).
 */
export function edgeStamp(E, S, cls, px, n, R = EDGE_R, B = null, own = null, id = 0) {
  const R2 = R * R;
  // B (facultatif, Uint16Array S×S, 0 au départ) : cache des voisins d'une autre classe (bits 0..7, + 256 = calculé) ;
  // un texel dont les 8 voisins sont de sa classe n'est jamais un bord (arête cachée sous un polygone, intérieur d'une
  // zone) : rejeté sans calcul
  if (!B) B = new Uint16Array(S * S);
  const NBO = [1, -1, S, -S, S + 1, -S + 1, S - 1, -S - 1];
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = px[j * 2], ay = px[j * 2 + 1], bx = px[i * 2], by = px[i * 2 + 1];
    const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy; if (L2 < 1e-10) continue;
    const bx0 = Math.min(ax, bx) - R, bx1 = Math.max(ax, bx) + R;
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by) - R - 0.5)), y1 = Math.min(S - 1, Math.floor(Math.max(ay, by) + R - 0.5));
    if (y0 > y1 || bx1 < 0.5 || bx0 > S - 0.5) continue;
    const hr = Math.abs(vy) > 1e-9 ? (R * Math.sqrt(L2)) / Math.abs(vy) : 0;
    for (let y = y0; y <= y1; y++) {
      const yc = y + 0.5;
      let xa = bx0, xb = bx1;
      if (hr) { const xl = ax + ((yc - ay) * vx) / vy; if (xl - hr > xa) xa = xl - hr; if (xl + hr < xb) xb = xl + hr; }
      const x0 = Math.max(0, Math.ceil(xa - 0.5)), x1 = Math.min(S - 1, Math.floor(xb - 0.5));
      for (let x = x0, o = y * S + x0; x <= x1; x++, o++) {
        const oa = own ? own[o] : 0; if (oa > id) continue; // peint après ce polygone : aucun de ses bords n'est le sien
        let bf = B[o];
        if (bf === 0) {
          const c = cls[o];
          if (x > 0 && y > 0 && x < S - 1 && y < S - 1) { // bits dans l'ordre de NB8
            bf = 256 | (cls[o + 1] !== c ? 1 : 0) | (cls[o - 1] !== c ? 2 : 0) | (cls[o + S] !== c ? 4 : 0) | (cls[o - S] !== c ? 8 : 0)
              | (cls[o + S + 1] !== c ? 16 : 0) | (cls[o - S + 1] !== c ? 32 : 0) | (cls[o + S - 1] !== c ? 64 : 0) | (cls[o - S - 1] !== c ? 128 : 0);
          } else {
            bf = 256;
            for (let k = 0; k < 16; k += 2) { const ux = x + NB8[k], uy = y + NB8[k + 1]; if (ux >= 0 && uy >= 0 && ux < S && uy < S && cls[uy * S + ux] !== c) bf |= 1 << (k >> 1); }
          }
          B[o] = bf;
        }
        if (bf === 256) continue;
        const pxc = x + 0.5, wx = pxc - ax, wy = yc - ay;
        let t = (wx * vx + wy * vy) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = wx - vx * t, ey = wy - vy * t, d2 = ex * ex + ey * ey;
        if (d2 > R2 || d2 >= EQ2[E[o]]) continue;
        const s1 = vx * wy - vy * wx; // côté du centre du texel par rapport à l'arête
        for (let bits = bf & 255; bits; bits &= bits - 1) { // voisins d'une autre classe seulement
          const kk = 31 - Math.clz32(bits & -bits);
          if (own) { const ou = own[o + NBO[kk]]; if (oa === id ? ou > id : ou !== id) continue; }
          const dx = NB8[kk * 2], dy = NB8[kk * 2 + 1];
          const s2 = vx * (wy + dy) - vy * (wx + dx); // côté du centre du voisin
          if ((s1 > 1e-6 && s2 > 1e-6) || (s1 < -1e-6 && s2 < -1e-6)) continue; // (centre sur l'arête : accepté)
          const s3 = dx * (ay - yc) - dy * (ax - pxc), s4 = dx * (by - yc) - dy * (bx - pxc); // a et b de part et d'autre de (texel, voisin)
          if ((s3 > 1e-9 && s4 > 1e-9) || (s3 < -1e-9 && s4 < -1e-9)) continue;
          E[o] = (Math.sqrt(d2) * EDGE_SCALE + 0.5) | 0; break;
        }
      }
    }
  }
}

/**
 * Masque 'legacy' (Paris) : codage des canaux V (parc) et B (minéral) près de leurs bords. Le canvas donne une
 * couverture anticrénelée, dont l'isoligne 0,5 interpolée ondule d'un texel à l'autre sur un bord en biais (escalier
 * adouci de 2 à 3,5 m). Près d'un bord, la valeur devient une distance signée au bord : 128 + d · LEG_SCALE (d en
 * texels, > 0 dedans), que le filtrage bilinéaire interpole en ligne droite. Ailleurs (0 / 255) rien ne change.
 */
export const LEG_SCALE = 60, LEG_R = 1.6;
/**
 * Pose la distance signée au bord des canaux V (1) et B (2) du masque 'legacy' (data RGBA S×S : la couverture relue du
 * canvas, modifiée sur place) pour les texels à moins de LEG_R texel d'un bord modélisé : arêtes de polygones (segs :
 * [ax, az, bx, bz, canaux (bits 1 << ch)]), traits arrondis (caps : [ax, az, bx, bz, r]) et disques (circ : [cx, cz, r])
 * du canal B, en coordonnées monde ; texel (i, j) de centre monde (x0 + (i + 0.5) / sx, z0 + (j + 0.5) / sz). Un bord
 * n'est retenu que s'il sépare le texel d'un voisin (8-connexité) de l'autre côté du seuil (> 128 : dedans) : bord
 * réel, pas un trait caché ou rogné. done : Uint8 S×S, bit 1 << ch = texel déjà posé (on garde le bord le plus proche),
 * bits 8 à 64 : cache du voisinage.
 */
export function legacyEdges(data, S, segs, caps, circ, x0, z0, sx, sz, done) {
  const R = LEG_R, isx = 1 / sx, isz = 1 / sz;
  // cache dans done : bit cb = voisinage calculé, bit bb = texel de bord (un voisin de l'autre côté du seuil 0,5)
  const isBorder = (ch, x, y, o) => {
    const cb = ch === 1 ? 8 : 32, bb = ch === 1 ? 16 : 64;
    const f = done[o];
    if (f & cb) return (f & bb) !== 0;
    const q = o * 4 + ch, ins = data[q] > 128, S4 = S * 4; let b = false;
    if (x > 0 && y > 0 && x < S - 1 && y < S - 1) {
      b = (data[q + 4] > 128) !== ins || (data[q - 4] > 128) !== ins || (data[q + S4] > 128) !== ins || (data[q - S4] > 128) !== ins
        || (data[q + S4 + 4] > 128) !== ins || (data[q - S4 + 4] > 128) !== ins || (data[q + S4 - 4] > 128) !== ins || (data[q - S4 - 4] > 128) !== ins;
    } else for (let k = 0; k < 16 && !b; k += 2) { const ux = x + NB8[k], uy = y + NB8[k + 1]; if (ux >= 0 && uy >= 0 && ux < S && uy < S && (data[(uy * S + ux) * 4 + ch] > 128) !== ins) b = true; }
    done[o] = f | cb | (b ? bb : 0);
    return b;
  };
  // les prédicats des requêtes CPU (> 128 dedans, < 128 dehors) ne changent jamais : un texel à 128 tout juste reste tel.
  // Zones réunies (traits qui se croisent, parcs voisins) : dehors, la distance à la réunion est la plus petite des
  // distances aux formes ; dedans, elle est au moins la plus grande des distances aux formes qui contiennent le texel
  // (le bord d'un trait recouvert par un autre ne tire pas le bord vers l'intérieur)
  const put = (ch, o, inside, dpx) => {
    const bit = 1 << ch;
    if (done[o] & bit) { const cur = Math.abs(data[o * 4 + ch] - 128), nv = dpx * LEG_SCALE; if (inside ? nv <= cur : nv >= cur) return; }
    else if (data[o * 4 + ch] === 128) return;
    let v = Math.round(128 + (inside ? dpx : -dpx) * LEG_SCALE); v = v < 0 ? 0 : v > 255 ? 255 : v;
    if (inside && v < 129) v = 129; if (!inside && v > 127) v = 127;
    data[o * 4 + ch] = v; done[o] |= bit;
  };
  // arêtes de polygones : en pixels (la transformation monde → pixel est affine : bord exact) ; sg[4] = canaux
  // (bits 1 << ch) : un bord de parc sert à V et à B en une seule passe
  for (const sg of segs) {
    const chm = sg[4];
    const ax = (sg[0] - x0) * sx, ay = (sg[1] - z0) * sz, bx = (sg[2] - x0) * sx, by = (sg[3] - z0) * sz;
    const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy; if (L2 < 1e-10) continue;
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by) - R - 0.5)), y1 = Math.min(S - 1, Math.floor(Math.max(ay, by) + R - 0.5));
    const bx0 = Math.min(ax, bx) - R, bx1 = Math.max(ax, bx) + R;
    if (y0 > y1 || bx1 < 0.5 || bx0 > S - 0.5) continue;
    const hr = Math.abs(vy) > 1e-9 ? (R * Math.sqrt(L2)) / Math.abs(vy) : 0;
    for (let y = y0; y <= y1; y++) {
      const yc = y + 0.5; let xa = bx0, xb = bx1;
      if (hr) { const xl = ax + ((yc - ay) * vx) / vy; if (xl - hr > xa) xa = xl - hr; if (xl + hr < xb) xb = xl + hr; }
      const i0 = Math.max(0, Math.ceil(xa - 0.5)), i1 = Math.min(S - 1, Math.floor(xb - 0.5));
      for (let x = i0, o = y * S + i0; x <= i1; x++, o++) {
        const pxc = x + 0.5, wx = pxc - ax, wy = yc - ay;
        let t = (wx * vx + wy * vy) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = wx - vx * t, ey = wy - vy * t, d2 = ex * ex + ey * ey;
        if (d2 > R * R) continue;
        const s1 = vx * wy - vy * wx;
        for (let ch = 1; ch <= 2; ch++) {
          if (!(chm & (1 << ch)) || !isBorder(ch, x, y, o)) continue;
          const ins = data[o * 4 + ch] > 128;
          for (let k = 0; k < 16; k += 2) {
            const dx = NB8[k], dy = NB8[k + 1], ux = x + dx, uy = y + dy;
            if (ux < 0 || uy < 0 || ux >= S || uy >= S || (data[(uy * S + ux) * 4 + ch] > 128) === ins) continue;
            const s2 = vx * (wy + dy) - vy * (wx + dx);
            if ((s1 > 1e-6 && s2 > 1e-6) || (s1 < -1e-6 && s2 < -1e-6)) continue;
            const s3 = dx * (ay - yc) - dy * (ax - pxc), s4 = dx * (by - yc) - dy * (bx - pxc);
            if ((s3 > 1e-9 && s4 > 1e-9) || (s3 < -1e-9 && s4 < -1e-9)) continue;
            put(ch, o, ins, Math.sqrt(d2)); break;
          }
        }
      }
    }
  }
  // traits arrondis et disques : distance monde au bord (|d - r|), convertie en pixels selon la normale locale
  const Rw = R / Math.min(sx, sz); // bande en mètres (majorant)
  const one = (ax, az, bx, bz, r) => {
    const vx = bx - ax, vz = bz - az, L2 = vx * vx + vz * vz, iL2 = L2 > 0 ? 1 / L2 : 0;
    const pax = (ax - x0) * sx, pay = (az - z0) * sz, pbx = (bx - x0) * sx, pby = (bz - z0) * sz, pvx = pbx - pax, pvy = pby - pay;
    const W = r * Math.max(sx, sz) + R, Lp = Math.sqrt(pvx * pvx + pvy * pvy);
    const y0 = Math.max(0, Math.ceil(Math.min(pay, pby) - W - 0.5)), y1 = Math.min(S - 1, Math.floor(Math.max(pay, pby) + W - 0.5));
    const bx0 = Math.min(pax, pbx) - W, bx1 = Math.max(pax, pbx) + W;
    if (y0 > y1 || bx1 < 0.5 || bx0 > S - 0.5) return;
    const hr = Lp > 1e-9 && Math.abs(pvy) > 1e-9 ? (W * Lp) / Math.abs(pvy) : 0;
    const rlo = Math.max(0, r - Rw), rhi = r + Rw, rlo2 = rlo * rlo, rhi2 = rhi * rhi;
    const sdAt = (xw, zw) => { let t = ((xw - ax) * vx + (zw - az) * vz) * iL2; t = t < 0 ? 0 : t > 1 ? 1 : t; const ex = xw - ax - vx * t, ez = zw - az - vz * t; return Math.sqrt(ex * ex + ez * ez) - r; };
    for (let y = y0; y <= y1; y++) {
      const yc = y + 0.5, zw = z0 + yc * isz; let xa = bx0, xb = bx1;
      if (hr) { const xl = pax + ((yc - pay) * pvx) / pvy; if (xl - hr > xa) xa = xl - hr; if (xl + hr < xb) xb = xl + hr; }
      const i0 = Math.max(0, Math.ceil(xa - 0.5)), i1 = Math.min(S - 1, Math.floor(xb - 0.5));
      for (let x = i0, o = y * S + i0; x <= i1; x++, o++) {
        const xw = x0 + (x + 0.5) * isx;
        let t = ((xw - ax) * vx + (zw - az) * vz) * iL2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = xw - ax - vx * t, ez = zw - az - vz * t, e2 = ex * ex + ez * ez;
        if (e2 > rhi2 || e2 < rlo2) continue; // loin du bord du trait
        if (!isBorder(2, x, y, o)) continue;
        const dist = Math.sqrt(e2), sd = dist - r;
        const nx = dist > 1e-9 ? ex / dist : 1, nz = dist > 1e-9 ? ez / dist : 0;
        const dpx = Math.abs(sd) / Math.sqrt(nx * nx * isx * isx + nz * nz * isz * isz);
        if (dpx > R) continue;
        const ins = data[o * 4 + 2] > 128;
        for (let k = 0; k < 16; k += 2) {
          const ux = x + NB8[k], uy = y + NB8[k + 1];
          if (ux < 0 || uy < 0 || ux >= S || uy >= S || (data[(uy * S + ux) * 4 + 2] > 128) === ins) continue;
          const su = sdAt(xw + NB8[k] * isx, zw + NB8[k + 1] * isz);
          if ((sd > 0 && su > 0) || (sd < 0 && su < 0)) continue;
          put(2, o, ins, dpx); break;
        }
      }
    }
  };
  for (const c of caps) one(c[0], c[1], c[2], c[3], c[4]);
  for (const c of circ) one(c[0], c[1], c[0], c[1], c[2]);
}

/** Nombre maximal de chenaux de fleuve prolongés au-delà du masque (taille du tableau d'uniformes du shader du sol). */
export const MAX_OUTER = 8;
/**
 * Chenaux du fleuve qui sortent du rectangle [x0, x1] × [z0, z1] : intervalles d'eau relevés sur chaque bord (1 m
 * à l'intérieur), au pas de 1 m. side : 0 ouest (x < x0), 1 est (x > x1), 2 nord (z < z0), 3 sud (z > z1) ; [a, b] le
 * long du bord (z pour ouest/est, x pour nord/sud). Les plus larges d'abord, MAX_OUTER au plus.
 */
export function outerRiverChannels(polys, islandSet, x0, z0, x1, z1) {
  const set = new PolySet(); for (const p of polys) set.add(p); set.freeze();
  const wet = (x, z) => set.contains(x, z) && !(islandSet && islandSet.contains(x, z));
  const out = [];
  const scan = (side, lo, hi, at) => {
    let s = null;
    for (let t = Math.ceil(lo); t <= Math.floor(hi) + 1; t++) {
      const w = t <= hi && wet(...at(t));
      if (w && s === null) s = t; else if (!w && s !== null) { if (t - 1 - s >= 4) out.push({ side, a: s - 0.5, b: t - 0.5 }); s = null; }
    }
  };
  scan(0, z0, z1, (t) => [x0 + 1, t]); scan(1, z0, z1, (t) => [x1 - 1, t]);
  scan(2, x0, x1, (t) => [t, z0 + 1]); scan(3, x0, x1, (t) => [t, z1 - 1]);
  return out.sort((p, q) => q.b - q.a - (p.b - p.a)).slice(0, MAX_OUTER);
}
/** Polygone d'eau d'un chenal prolongé : du bord du masque (2 m en deçà) jusqu'à len au-delà. */
export function channelPoly(c, x0, z0, x1, z1, len = 12000) {
  const { side, a, b } = c;
  if (side === 0) return [[x0 + 2, a], [x0 + 2, b], [x0 - len, b], [x0 - len, a]];
  if (side === 1) return [[x1 - 2, a], [x1 + len, a], [x1 + len, b], [x1 - 2, b]];
  if (side === 2) return [[a, z0 + 2], [a, z0 - len], [b, z0 - len], [b, z0 + 2]];
  return [[a, z1 - 2], [b, z1 - 2], [b, z1 + len], [a, z1 + len]];
}

export function createMasks(ctx, Q, profile, extra = {}) {
  const { THREE, BOUNDS, worldData } = ctx;
  const cfg = profile.mask || { mode: 'legacy', size: { high: 4096 }, margin: 700 };
  const MARGIN = cfg.margin ?? 700;
  const x0 = BOUNDS.minX - MARGIN, z0 = BOUNDS.minZ - MARGIN;
  const sizeX = BOUNDS.maxX - BOUNDS.minX + 2 * MARGIN, sizeZ = BOUNDS.maxZ - BOUNDS.minZ + 2 * MARGIN;

  const river = worldData.river || {};
  const riverPolys = (river.polygons || []).filter((p) => p && p.length >= 3);
  const islands = (river.islands || []).map((i) => i.polygon || i).filter((p) => p && p.length >= 3);
  // bords du fleuve coupés à la limite des données : prolongés vers l'extérieur
  const CLIP = 140, EXT = [];
  const outside = (p) => (p[0] < BOUNDS.minX - CLIP ? 1 : 0) | (p[0] > BOUNDS.maxX + CLIP ? 2 : 0) | (p[1] < BOUNDS.minZ - CLIP ? 4 : 0) | (p[1] > BOUNDS.maxZ + CLIP ? 8 : 0);
  for (const poly of riverPolys) for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], m = outside(a) & outside(b);
    if (!m) continue;
    const ex = (m & 1 ? -1 : m & 2 ? 1 : 0) * 1500, ez = (m & 4 ? -1 : m & 8 ? 1 : 0) * 1500;
    EXT.push([[a[0], a[1]], [b[0], b[1]], [b[0] + ex, b[1] + ez], [a[0] + ex, a[1] + ez]]);
  }
  // --- au-delà du rectangle du masque (sol lointain, jupe) : le fleuve continue jusqu'à l'horizon en chenal droit,
  // perpendiculaire au bord, de la largeur qu'il a sur le bord du masque. Le shader du sol l'évide (outer.vec), le plan
  // d'eau le couvre (ces chenaux sont dans waterPolys) et la jupe le borde de berges (ground.js) : ni bassin coupé net
  // au bord du masque, ni bande de ciel (le vide et l'eau ont exactement la même emprise).
  const islandSet = new PolySet(); for (const p of islands) islandSet.add(p); islandSet.freeze();
  const X1m = x0 + sizeX, Z1m = z0 + sizeZ;
  const outerChannels = outerRiverChannels([...riverPolys, ...EXT], islandSet, x0, z0, X1m, Z1m);
  // bords des chenaux (relevés au mètre) recalés sur les côtés des prolongements EXT qui traversent le bord du masque :
  // la berge dans le masque (extBanks) et celle du chenal prolongé sont alors alignées (pas de marche au bord du masque)
  for (const c of outerChannels) {
    const alongX = c.side < 2, e = c.side === 0 ? x0 : c.side === 1 ? X1m : c.side === 2 ? z0 : Z1m;
    for (const q of EXT) for (const [p, r] of [[q[0], q[3]], [q[1], q[2]]]) {
      if (alongX ? Math.abs(p[1] - r[1]) > 1e-6 : Math.abs(p[0] - r[0]) > 1e-6) continue; // côté perpendiculaire au bord
      const u0 = alongX ? p[0] : p[1], u1 = alongX ? r[0] : r[1], t = alongX ? p[1] : p[0];
      if (e < Math.min(u0, u1) || e > Math.max(u0, u1)) continue;
      if (Math.abs(t - c.a) < 1) c.a = t; else if (Math.abs(t - c.b) < 1) c.b = t;
    }
  }
  const OUT = outerChannels.map((c) => channelPoly(c, x0, z0, X1m, Z1m, (profile.skirt || 7000) + 3000));
  const outer = {
    channels: outerChannels, rect: new THREE.Vector4(x0, z0, X1m, Z1m),
    vec: Array.from({ length: MAX_OUTER }, (_, i) => { const c = outerChannels[i]; return c ? new THREE.Vector4(c.side, c.a, c.b, 0) : new THREE.Vector4(-1, 0, 0, 0); }),
  };
  // --- eau : test analytique. waterPolys = fleuve + prolongements + rubans des canaux ; voidPolys = tranchées routières
  const waterPolys = [...riverPolys, ...EXT, ...OUT, ...(extra.waterRibbons || [])];
  const voidPolys = extra.voidQuads || [];
  const waterSet = new PolySet(), riverSet = new PolySet();
  for (const p of waterPolys) waterSet.add(p);
  for (const p of riverPolys) riverSet.add(p);
  for (const p of EXT) riverSet.add(p);
  for (const p of OUT) riverSet.add(p);
  waterSet.freeze(); riverSet.freeze();
  const isWater = (x, z) => waterSet.contains(x, z) && !islandSet.contains(x, z);
  /** Dans le fleuve proprement dit (plan d'eau à WATER_LEVEL), canaux et ruisseaux exclus. */
  const isRiver = (x, z) => riverSet.contains(x, z) && !islandSet.contains(x, z);
  const nearWater = (x, z, pad) => isWater(x, z) || isWater(x + pad, z) || isWater(x - pad, z) || isWater(x, z + pad) || isWater(x, z - pad);
  // berges des prolongements du fleuve (EXT) dans le rectangle du masque : river.js n'y bâtit pas de quai (données
  // coupées à BOUNDS ± CLIP), le sol y est évidé jusqu'au bord du masque ; ground.js y dresse le mur de berge (sinon on
  // voit sous le sol depuis l'eau). Côtés longs des EXT, rognés au rectangle, qui ont l'eau d'un seul côté ; (nx, nz)
  // vers l'eau.
  const extBanks = [];
  for (const q of EXT) for (const [p, r] of [[q[0], q[3]], [q[1], q[2]]]) {
    const dx = r[0] - p[0], dz = r[1] - p[1]; let t0 = 0, t1 = 1, out = false;
    for (const [pp, qq] of [[-dx, p[0] - x0], [dx, X1m - p[0]], [-dz, p[1] - z0], [dz, Z1m - p[1]]]) {
      if (Math.abs(pp) < 1e-12) { if (qq < 0) out = true; continue; }
      const t = qq / pp; if (pp < 0) { if (t > t0) t0 = t; } else if (t < t1) t1 = t;
    }
    const L = Math.hypot(dx, dz) * (t1 - t0); if (out || L < 1) continue;
    const a = [p[0] + dx * t0, p[1] + dz * t0], b = [p[0] + dx * t1, p[1] + dz * t1];
    let nx = -dz / Math.hypot(dx, dz), nz = dx / Math.hypot(dx, dz);
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, w1 = isRiver(mx + nx * 0.6, mz + nz * 0.6), w2 = isRiver(mx - nx * 0.6, mz - nz * 0.6);
    if (w1 === w2) continue; if (!w1) { nx = -nx; nz = -nz; }
    extBanks.push({ a, b, nx, nz });
  }

  const parkInfos = [];
  for (const pk of worldData.parks || []) { const poly = pk.polygon; if (!poly || poly.length < 3) continue; parkInfos.push({ park: pk, bb: polyBBox(poly), area: Math.abs(polyArea(poly)) }); }
  // emprise du sol urbain ; au-delà, le shader du sol passe à un terrain neutre (pas un trottoir gris répété jusqu'à
  // l'horizon). 'legacy' (Paris) : données + couronne d'immeubles de remplissage (fillerBuildings, jusqu'au bord du
  // masque). 'classes' (Toulouse) : les données seules (au-delà, tissu pavillonnaire bas : jardins plutôt que trottoir).
  const inner = cfg.mode === 'classes' ? new THREE.Vector4(BOUNDS.minX, BOUNDS.minZ, BOUNDS.maxX, BOUNDS.maxZ)
    : new THREE.Vector4(x0 + 40, z0 + 40, x0 + sizeX - 40, z0 + sizeZ - 40);
  // emprise des données proprement dites (au-delà : bande de bord, tuiles de remplissage) : variation anti-répétition
  const bounds = new THREE.Vector4(BOUNDS.minX, BOUNDS.minZ, BOUNDS.maxX, BOUNDS.maxZ);
  // centre du chargement des tuiles (le joueur) : l'estompage des allées des cartes fines se mesure depuis lui, comme
  // le rayon qui décide carte fine ou grossière (tenu à jour par ground.js)
  const lodCenter = new THREE.Vector2(0, 0);
  const common = { x0, z0, sizeX, sizeZ, parkInfos, riverPolys, islands, waterPolys, isWater, isRiver, nearWater, mode: cfg.mode, inner, outer, bounds, lodCenter, extBanks };

  // =====================================================================================================
  if (cfg.mode !== 'classes') {
    const S = (cfg.size && (cfg.size[ctx.quality] || cfg.size.high)) || Q.maskSize;
    const cv = document.createElement('canvas'); cv.width = S; cv.height = S;
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
    const sx = S / sizeX, sz = S / sizeZ;
    g.setTransform(sx, 0, 0, sz, -x0 * sx, -z0 * sz);
    const path = (poly) => { g.beginPath(); g.moveTo(poly[0][0], poly[0][1]); for (let i = 1; i < poly.length; i++) g.lineTo(poly[i][0], poly[i][1]); g.closePath(); };
    g.fillStyle = '#ff0000';
    for (const poly of waterPolys) { path(poly); g.fill(); }
    for (const poly of voidPolys) { path(poly); g.fill(); }
    g.fillStyle = '#000000';
    for (const poly of islands) { path(poly); g.fill(); }
    // parcs et places (additif sur V et B) ; les bords dessinés sont relevés pour legacyEdges (segs : bords des parcs
    // pour V et B (le parc efface B), des places pour B ; caps, circ (B) : allées en traits arrondis, rond central)
    const segs = [], caps = [], circ = [];
    // trait (a → b, demi-largeur r) rogné à la boîte du parc élargie de r + 2 m (au-delà, le parc le rogne déjà)
    const clipCap = (ax, az, bx, bz, r, bb) => {
      const m = r + 2, dx = bx - ax, dz = bz - az; let t0 = 0, t1 = 1;
      for (const [p, q] of [[-dx, ax - (bb.x0 - m)], [dx, bb.x1 + m - ax], [-dz, az - (bb.z0 - m)], [dz, bb.z1 + m - az]]) {
        if (Math.abs(p) < 1e-12) { if (q < 0) return; continue; }
        const t = q / p; if (p < 0) { if (t > t0) t0 = t; } else if (t < t1) t1 = t;
      }
      if (t0 < t1) caps.push([ax + dx * t0, az + dz * t0, ax + dx * t1, az + dz * t1, r]);
    };
    const edgesOf = (poly, chm) => { for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; segs.push([a[0], a[1], b[0], b[1], chm]); } };
    g.globalCompositeOperation = 'lighter';
    for (const pl of worldData.plazas || []) { if (!pl.polygon || pl.polygon.length < 3) continue; g.fillStyle = '#0000ff'; path(pl.polygon); g.fill(); edgesOf(pl.polygon, 4); }
    for (const info of parkInfos) {
      const poly = info.park.polygon, { bb, area } = info;
      edgesOf(poly, 6);
      g.save(); path(poly); g.clip();
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = '#00ff00'; g.fillRect(bb.x0 - 5, bb.z0 - 5, bb.x1 - bb.x0 + 10, bb.z1 - bb.z0 + 10);
      // allées : pourtour + axes + trame pour les grands jardins (stabilisé = G+B)
      g.strokeStyle = '#00ffff'; g.lineJoin = 'round'; g.lineCap = 'round';
      const rnd = mulberry32((poly[0][0] * 31 + poly[0][1] * 17) | 0);
      g.lineWidth = area > 20000 ? 14 : 7; path(poly); g.stroke();
      for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; caps.push([a[0], a[1], b[0], b[1], g.lineWidth / 2]); }
      if (area > 2500) {
        let best = 0, ang = 0;
        for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > best) { best = l; ang = Math.atan2(b[1] - a[1], b[0] - a[0]); } }
        const cx = (bb.x0 + bb.x1) / 2, cz = (bb.z0 + bb.z1) / 2, R = Math.hypot(bb.x1 - bb.x0, bb.z1 - bb.z0);
        const ux = Math.cos(ang), uz = Math.sin(ang);
        const line = (ox, oz, dx, dz, w) => { g.lineWidth = w; g.beginPath(); g.moveTo(cx + ox - dx * R, cz + oz - dz * R); g.lineTo(cx + ox + dx * R, cz + oz + dz * R); g.stroke(); clipCap(cx + ox - dx * R, cz + oz - dz * R, cx + ox + dx * R, cz + oz + dz * R, w / 2, bb); };
        const main = area > 60000 ? 12 : 5;
        line(0, 0, ux, uz, main); line(0, 0, -uz, ux, main * 0.8);
        if (area > 30000) {
          const step = area > 150000 ? 90 : 60;
          for (let k = -6; k <= 6; k++) { if (!k) continue; line(-uz * k * step, ux * k * step, ux, uz, 4.5); line(ux * k * step * 1.4, uz * k * step * 1.4, -uz, ux, 4.5); }
          const rc = 16 + rnd() * 8; g.fillStyle = '#00ffff'; g.beginPath(); g.arc(cx, cz, rc, 0, Math.PI * 2); g.fill(); circ.push([cx, cz, rc]);
        }
      }
      g.restore();
      g.globalCompositeOperation = 'lighter';
    }
    g.globalCompositeOperation = 'source-over';
    g.setTransform(1, 0, 0, 1, 0, 0);
    const img = g.getImageData(0, 0, S, S).data;
    // près des bords : distance signée au lieu de la couverture (bords droits après filtrage). Le côté (> 128 : dedans)
    // ne change pas : les requêtes CPU lisent les mêmes octets. La texture est faite des octets relus ; le canvas n'a
    // plus d'usage, il est libéré.
    const data = new Uint8Array(img.buffer, img.byteOffset, img.byteLength), done = new Uint8Array(S * S);
    legacyEdges(data, S, segs, caps, circ, x0, z0, sx, sz, done);
    cv.width = cv.height = 1;
    const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.flipY = false; tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter;
    tex.colorSpace = THREE.NoColorSpace; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
    // lecture des octets comme sur l'ancien canvas (outils d'audit : texture.image.getContext('2d').getImageData) ;
    // ni copie ni canvas : le tableau de la texture lui-même, en lecture
    tex.image.getContext = () => ({ getImageData: () => ({ data, width: S, height: S }) });
    const G = 1, B = 2; // canaux lus par les requêtes CPU
    const at = (ch, x, z) => {
      let px = ((x - x0) * sx) | 0, pz = ((z - z0) * sz) | 0;
      if (px < 0) px = 0; else if (px >= S) px = S - 1; if (pz < 0) pz = 0; else if (pz >= S) pz = S - 1;
      return data[(pz * S + px) * 4 + ch];
    };
    return {
      ...common, texture: tex, rect: new THREE.Vector4(x0, z0, 1 / sizeX, 1 / sizeZ), size: S, texel: sizeX / S,
      isGrass: (x, z) => at(G, x, z) > 128 && at(B, x, z) < 128,
      isPark: (x, z) => at(G, x, z) > 128,
      isPlaza: (x, z) => at(B, x, z) > 128 && at(G, x, z) < 128,
      classAt: (x, z) => (at(G, x, z) > 128 ? (at(B, x, z) > 128 ? C_GRAVEL : C_GRASS) : at(B, x, z) > 128 ? C_PAVE : C_BASE),
      fineFor: () => null, areasNear: () => [],
    };
  }

  // =====================================================================================================
  // mode 'classes'
  const S = cfg.coarse || 2048, sx = S / sizeX, sz = S / sizeZ;
  // classe d'un polygone de sol : celle de sa nature, sauf avis du profil de la ville (nombre = classe imposée, < 0 = ignoré)
  const areaClass = (kind, cx, cz, a) => { const c = profile.areaClass ? profile.areaClass(kind, cx, cz, a) : undefined; return c === undefined ? KIND_CLASS[kind] : c; };
  // polygones de sol classés, dans l'ordre de peinture (les derniers recouvrent les premiers)
  const items = []; // { poly, cls, prio, bb }
  for (const a of worldData.pois?.areas || []) {
    const poly = a?.polygon; if (!poly || poly.length < 3) continue;
    const bb = polyBBox(poly), cls = areaClass(a.kind, (bb.x0 + bb.x1) / 2, (bb.z0 + bb.z1) / 2, a);
    if (cls === undefined || cls === null || cls < 0) continue;
    items.push({ poly, cls, prio: KIND_PRIO[a.kind] ?? 4, bb, kind: a.kind });
  }
  for (const info of parkInfos) items.push({ poly: info.park.polygon, cls: C_GRASS, prio: 4.5, bb: info.bb, kind: 'park' });
  for (const pl of worldData.plazas || []) { if (!pl.polygon || pl.polygon.length < 3) continue; items.push({ poly: pl.polygon, cls: C_PAVE, prio: 12.5, bb: polyBBox(pl.polygon), kind: 'plaza' }); }
  items.sort((a, b) => a.prio - b.prio);
  // allées des parcs (pois.paths footway) : rubans de stabilisé peints par-dessus les pelouses, à haute résolution seulement
  const pathLines = [];
  for (const p of worldData.pois?.paths || []) { if (!p || p.kind !== 'footway' || p.riverbank || !Array.isArray(p.points) || p.points.length < 2) continue; pathLines.push(p); }
  // cartes fines : F texels pour la tuile + 1 texel de marge de chaque côté (raccord sans couture)
  const F = cfg.fine || 256, FS = F * 2, TL = TILE / (F - 2);
  // rangement par tuile : boîte englobante élargie de la marge d'une carte fine (2 texels), sinon un polygone qui
  // n'entre que dans la marge d'une tuile voisine y manque (couture aux arêtes de tuile)
  const byTile = new Map(), pathsByTile = new Map(), roadsByTile = new Map(), waterByTile = new Map(), voidByTile = new Map(), islandByTile = new Map();
  const PAD = 2 * TL;
  const bucket = (map, bb, v) => {
    for (let ix = Math.floor((bb.x0 - PAD) / TILE); ix <= Math.floor((bb.x1 + PAD) / TILE); ix++) for (let iz = Math.floor((bb.z0 - PAD) / TILE); iz <= Math.floor((bb.z1 + PAD) / TILE); iz++) {
      const k = (ix + 512) * 1024 + iz + 512; let a = map.get(k); if (!a) map.set(k, (a = [])); a.push(v);
    }
  };
  items.forEach((it, i) => bucket(byTile, it.bb, i));
  const lineBB = (pts, m) => { let bx0 = Infinity, bx1 = -Infinity, bz0 = Infinity, bz1 = -Infinity; for (const q of pts) { if (q[0] < bx0) bx0 = q[0]; if (q[0] > bx1) bx1 = q[0]; if (q[1] < bz0) bz0 = q[1]; if (q[1] > bz1) bz1 = q[1]; } return { x0: bx0 - m, x1: bx1 + m, z0: bz0 - m, z1: bz1 + m }; };
  pathLines.forEach((p) => bucket(pathsByTile, lineBB(p.points, 5), p));
  // voies vues de loin (chaussée C_ROADFAR, rues piétonnes C_PAVE) : mêmes voies dans la carte grossière et les cartes
  // fines, sinon la matière change au rayon fin
  const farRoads = [];
  for (const r of worldData.roads || []) { if (!r.points || r.points.length < 2 || r.tunnel) continue; if ((r.width || 6) < 5 && r.kind !== 'pedestrian') continue; farRoads.push(r); }
  farRoads.forEach((r) => bucket(roadsByTile, lineBB(r.points, (r.width || 6) / 2 + 2), r));
  for (const p of waterPolys) bucket(waterByTile, polyBBox(p), p);
  for (const p of voidPolys) bucket(voidByTile, polyBBox(p), p);
  for (const p of islands) bucket(islandByTile, polyBBox(p), p);

  const px = new Float64Array(8192);
  /** Rastérise une liste de polygones dans buf (S×S) avec la transformation monde → pixel donnée. */
  const toPx = (poly, ox, oz, kx, kz) => {
    const n = Math.min(poly.length, 4096);
    for (let i = 0; i < n; i++) { px[i * 2] = (poly[i][0] - ox) * kx; px[i * 2 + 1] = (poly[i][1] - oz) * kz; }
    return n;
  };
  const raster = (buf, SS, poly, ox, oz, kx, kz, value, only = null) => { fillPoly(buf, SS, px, toPx(poly, ox, oz, kx, kz), value, only); };
  // voie (polyligne de largeur w) en quadrilatères, un par segment, prolongés de 0,3 w aux deux bouts (jonctions sans trou)
  const quad = [[0, 0], [0, 0], [0, 0], [0, 0]];
  const roadQuads = (pts, w, fn) => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1]; let dx = b[0] - a[0], dz = b[1] - a[1]; const l = Math.hypot(dx, dz); if (l < 0.01) continue; dx /= l; dz /= l;
      const nx = -dz * w / 2, nz = dx * w / 2, e = w * 0.3;
      quad[0][0] = a[0] - dx * e + nx; quad[0][1] = a[1] - dz * e + nz; quad[1][0] = b[0] + dx * e + nx; quad[1][1] = b[1] + dz * e + nz;
      quad[2][0] = b[0] + dx * e - nx; quad[2][1] = b[1] + dz * e - nz; quad[3][0] = a[0] - dx * e - nx; quad[3][1] = a[1] - dz * e - nz;
      fn(quad);
    }
  };
  const rasterLine = (buf, SS, pts, w, ox, oz, kx, kz, value) => roadQuads(pts, w, (q) => raster(buf, SS, q, ox, oz, kx, kz, value));

  // --- carte grossière de toute la ville : classes + routes vues de loin + évidements
  const cls = new Uint8Array(S * S), vd = new Uint8Array(S * S);
  for (const it of items) raster(cls, S, it.poly, x0, z0, sx, sz, it.cls);
  const texelC = sizeX / S;
  const roadClass = (r) => (r.kind === 'pedestrian' ? C_PAVE : C_ROADFAR);
  for (const r of farRoads) rasterLine(cls, S, r.points, Math.max(r.width || 6, texelC * 1.1), x0, z0, sx, sz, roadClass(r));
  for (const p of waterPolys) raster(vd, S, p, x0, z0, sx, sz, 255);
  for (const p of voidPolys) raster(vd, S, p, x0, z0, sx, sz, 255);
  for (const p of islands) raster(vd, S, p, x0, z0, sx, sz, 0);
  // R = évidé, G = classe (B et A : surcouche des cartes fines seulement)
  const pack = (c, v, SS) => { const d = new Uint8Array(SS * SS * 4); for (let i = 0, j = 0; i < SS * SS; i++, j += 4) { d[j] = v[i]; d[j + 1] = c[i]; d[j + 2] = 255; d[j + 3] = 255; } return d; };
  const mkTex = (data, SS, format = THREE.RGBAFormat) => {
    const t = new THREE.DataTexture(data, SS, SS, format, THREE.UnsignedByteType);
    t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.flipY = false;
    t.colorSpace = THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
    return t;
  };
  const texture = mkTex(pack(cls, vd, S), S);
  const classAt = (x, z) => {
    let ix = ((x - x0) * sx) | 0, iz = ((z - z0) * sz) | 0;
    if (ix < 0) ix = 0; else if (ix >= S) ix = S - 1; if (iz < 0) iz = 0; else if (iz >= S) iz = S - 1;
    return cls[iz * S + ix];
  };

  // --- cartes fines par tuile (à la demande) : 1 texel de marge de chaque côté pour un raccord sans couture
  const LE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
  const fc = new Uint8Array(F * F), fo = new Uint32Array(F * F), fv2 = new Uint8Array(FS * FS), fb = new Uint16Array(F * F), pOff = [];
  let pool = new Float64Array(65536);
  // allées : estompées avec la distance au joueur avant le rayon fin (la carte grossière, à texels de 8 m, ne peut pas
  // les porter sans escalier ni trou) : aucune allée n'apparaît d'un coup au passage d'une tuile en carte fine
  const FR = profile.mask?.fineRadius || 750, pathFade = new THREE.Vector2(FR * 0.6, FR * 0.88);
  function fineFor(ix, iz) {
    const key = (ix + 512) * 1024 + iz + 512;
    const tl = TL, ox = ix * TILE - tl, oz = iz * TILE - tl, span = TILE + 2 * tl, k = F / span;
    fc.fill(C_BASE); fo.fill(0);
    // classes : MÊMES polygones de sol, dans le même ordre, que la carte grossière, à la résolution fine. Chaque forme
    // peinte (polygone, quadrilatère de voie) reçoit un numéro croissant ; fo garde celui de la dernière qui a changé
    // la classe du texel. Sommets en texels gardés pour le champ des bords : pool, pOff = (début, sommets, numéro) ;
    // une forme qui n'a changé aucun texel ne borde rien (pas gardée).
    let pn = 0, id = 0; pOff.length = 0;
    const keep = (n) => {
      if (pn + n * 2 > pool.length) { const g = new Float64Array(Math.max(pool.length * 2, pn + n * 2)); g.set(pool.subarray(0, pn)); pool = g; }
      pool.set(px.subarray(0, n * 2), pn); pOff.push(pn, n, id); pn += n * 2;
    };
    const ids = byTile.get(key);
    if (ids) for (const i of ids) { const n = toPx(items[i].poly, ox, oz, k, k); if (fillPoly(fc, F, px, n, items[i].cls, null, fo, ++id)) keep(n); }
    // voies vues de loin : mêmes voies (mêmes quadrilatères) que la carte grossière (sous les rubans de voirie à cette
    // distance) ; leurs bords entrent aussi dans le champ des bords
    const rl = roadsByTile.get(key);
    if (rl) for (const r of rl) { const c = roadClass(r); roadQuads(r.points, r.width || 6, (q) => { const n = toPx(q, ox, oz, k, k); if (fillPoly(fc, F, px, n, c, null, fo, ++id)) keep(n); }); }
    // bords de classes : distance de chaque texel de bord à l'arête de la forme qui le sépare d'un voisin d'une autre
    // classe (texture R8 à part : le shader en tire des bords droits et lisses, pas l'escalier des texels)
    const fe = new Uint8Array(F * F).fill(255);
    fb.fill(0);
    for (let q = 0; q < pOff.length; q += 3) edgeStamp(fe, F, fc, pool.subarray(pOff[q], pOff[q] + pOff[q + 1] * 2), pOff[q + 1], EDGE_R, fb, fo, pOff[q + 2]);
    // allées des espaces verts (seulement sur la pelouse, pas sur les places pavées ni la chaussée) : surcouche en champ
    // de distance (B = distance au bord, A = classe), bords droits et lisses au lieu d'un escalier de texels de 2 m.
    // Portée 1,5 texel : le filtrage bilinéaire ne mélange que des texels voisins du bord.
    // texture RGBA : R = évidé, G = classe, B = distance à la surcouche d'allées (255 = loin), A = classe de l'allée
    const data = new Uint8Array(F * F * 4);
    if (LE) { const d32 = new Uint32Array(data.buffer), b = 0x00ff0000 | (C_BASE << 24); for (let i = 0; i < F * F; i++) d32[i] = b | (fc[i] << 8); }
    else for (let i = 0, j = 0; i < F * F; i++, j += 4) { data[j + 1] = fc[i]; data[j + 2] = 255; data[j + 3] = C_BASE; }
    const pl = pathsByTile.get(key);
    if (pl) for (const p of pl) sdfLine(data, F, p.points, Math.max(2.2, Math.min(6, p.width || 3)) / 2, ox, oz, k, C_GRAVEL, 1.5 / k, PATH_OVER, fc);
    // évidements (sur-échantillonnés ×2 puis moyennés : bord lissé)
    const k2 = FS / span;
    const wl = waterByTile.get(key), vl = voidByTile.get(key), il = islandByTile.get(key);
    const anyVoid = !!(wl || vl);
    if (anyVoid) fv2.fill(0); // carte sur-échantillonnée remise à zéro seulement si elle sert
    if (wl) { for (const p of wl) raster(fv2, FS, p, ox, oz, k2, k2, 255); }
    if (vl) { for (const p of vl) raster(fv2, FS, p, ox, oz, k2, k2, 255); }
    if (il && anyVoid) for (const p of il) raster(fv2, FS, p, ox, oz, k2, k2, 0);
    if (anyVoid) for (let y = 0; y < F; y++) for (let x = 0; x < F; x++) { const o = (y * 2) * FS + x * 2; data[(y * F + x) * 4] = (fv2[o] + fv2[o + 1] + fv2[o + FS] + fv2[o + FS + 1]) >> 2; }
    return { texture: mkTex(data, F), edge: mkTex(fe, F, THREE.RedFormat), rect: new THREE.Vector4(ox, oz, 1 / span, 1 / span), size: F, inner, outer, bounds, overlay: true, pathFade, lodCenter };
  }
  const GREEN = new Uint8Array(16); for (const c of [1, 4, 5, 7, 12]) GREEN[c] = 1;
  return {
    ...common, texture, rect: new THREE.Vector4(x0, z0, 1 / sizeX, 1 / sizeZ), size: S, texel: 1.2,
    classAt,
    isGrass: (x, z) => { const c = classAt(x, z); return c === C_GRASS || c === C_FOREST || c === C_GARDEN; },
    isPark: (x, z) => GREEN[classAt(x, z)] === 1,
    isPlaza: (x, z) => classAt(x, z) === C_PAVE,
    fineFor,
    /** Polygones de sol classés touchant la tuile : [{ poly, cls, bb, kind }] (arbres des bois, haies, parkings…). */
    areasNear(ix, iz) { const ids = byTile.get((ix + 512) * 1024 + iz + 512); return ids ? ids.map((i) => items[i]) : []; },
  };
}
