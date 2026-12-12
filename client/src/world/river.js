// La Seine : eau (shader), quais maçonnés avec parapets, ponts à arches.
import { L_STONE, L_PLAIN, L_SIDEWALK, L_PAVE, createWaterNormal } from './textures.js';
import { Y_GROUND, Y_WALK } from './streets.js';
import { baseHeightAt } from '@shared/terrain.js';
import { pointInPoly } from './util.js';

const Y_QUAY = 0.12, PARAPET_H = 1.02;

/**
 * Plans d'eau dormante (lacs, mares) parmi les polygones du fleuve : groupes de polygones voisins (boîtes à moins de
 * 10 m) qui ne sont PAS un cours d'eau. Un cours d'eau sort de l'emprise de la carte (le fleuve) ou prolonge un canal
 * (pont-canal : morceau isolé au-dessus d'une route en tranchée). Fonction pure (tests sans navigateur).
 * @returns {Set<Array>} les polygones des lacs et mares
 */
export function stillWaters(polys, B, waterways) {
  const ponds = new Set();
  const canalPts = (Array.isArray(waterways) ? waterways : []).filter((w) => w && w.kind === 'canal' && Array.isArray(w.points))
    .flatMap((w) => w.points.flatMap((a, k) => { const b = w.points[k + 1]; if (!b) return [a]; const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5)); return Array.from({ length: n }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]); }));
  const P = polys, bb = P.map((p) => { let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity; for (const q of p) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < z0) z0 = q[1]; if (q[1] > z1) z1 = q[1]; } return [x0, x1, z0, z1]; });
  const near = (q, p) => { if (pointInPoly(q[0], q[1], p)) return true; for (let k = 0; k < p.length; k++) { const a = p[k], b = p[(k + 1) % p.length], ex = b[0] - a[0], ez = b[1] - a[1], l2 = ex * ex + ez * ez || 1; let t = ((q[0] - a[0]) * ex + (q[1] - a[1]) * ez) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t; if ((a[0] + ex * t - q[0]) ** 2 + (a[1] + ez * t - q[1]) ** 2 < 225) return true; } return false; };
  const comp = new Int32Array(P.length).fill(-1);
  for (let i = 0; i < P.length; i++) {
    if (comp[i] >= 0) continue;
    const stack = [i], members = []; comp[i] = i; const u = bb[i].slice();
    while (stack.length) {
      const a = stack.pop(); members.push(a); const A = bb[a];
      u[0] = Math.min(u[0], A[0]); u[1] = Math.max(u[1], A[1]); u[2] = Math.min(u[2], A[2]); u[3] = Math.max(u[3], A[3]);
      for (let b = 0; b < P.length; b++) { if (comp[b] >= 0) continue; const Bb = bb[b]; if (Bb[0] < A[1] + 10 && Bb[1] > A[0] - 10 && Bb[2] < A[3] + 10 && Bb[3] > A[2] - 10) { comp[b] = i; stack.push(b); } }
    }
    const exits = u[0] < B.minX + 30 || u[1] > B.maxX - 30 || u[2] < B.minZ + 30 || u[3] > B.maxZ - 30;
    const canal = !exits && canalPts.some((q) => q[0] > u[0] - 15 && q[0] < u[1] + 15 && q[1] > u[2] - 15 && q[1] < u[3] + 15 && members.some((m) => near(q, P[m])));
    if (!exits && !canal) for (const m of members) ponds.add(P[m]);
  }
  return ponds;
}

/**
 * Fleuve de la ville : construit d'un bloc au démarrage (ouvrage linéaire, coût proportionnel à la longueur des rives,
 * pas à la surface de la ville) dans son propre jeu de tuiles permanent `surf`.
 */
export function buildRiver(ctx, net, surf, masks, profile, levels) {
  const { THREE, scene, collision, WATER_LEVEL } = ctx;
  const heightAt = baseHeightAt;
  const QUAY = profile.quay?.wall || [214, 206, 190], BRIDGE = profile.quay?.bridge || [232, 222, 202], COPING = profile.quay?.coping || [226, 220, 208];
  void heightAt;
  const { roads } = net;
  // Pont Neuf : pierre claire à Paris seulement ; ailleurs (Toulouse : brique) la teinte des ponts de la ville
  const NEUF = profile.id === 'paris' && !profile.quay?.brickBridges ? [226, 214, 190] : BRIDGE;

  // ---------- 1. tronçons de route au-dessus de l'eau = ponts
  const decks = []; // {r, sa, sb, W}
  const o = { _k: 0 }, o2 = { _k: 0 };
  for (const r of roads) {
    const n = Math.max(1, Math.ceil(r._len / 2));
    let start = -1, last = -1; const iv = [];
    for (let i = 0; i <= n; i++) {
      const s = (r._len * i) / n; net.pointAt(r, s, 0, o);
      // une chaussée plus basse que le plan d'eau passe DESSOUS (tranchée sous un pont-canal) : ce n'est pas un pont
      if (masks.isRiver(o.x, o.z) && !((o.e || 0) < WATER_LEVEL)) { if (start < 0) start = s; last = s; }
      else if (start >= 0 && s - last > 6) { iv.push([start, last]); start = -1; }
    }
    if (start >= 0) iv.push([start, last]);
    for (const [a, b] of iv) {
      if (b - a < 6) continue;
      // parapet (axe W - 0,3, collision ±0,32) toujours hors de la chaussée, même sans trottoir : face intérieure à hw + 0,28
      const W = r._hw + r._sw + 0.9;
      decks.push({ r, sa: Math.max(0, a - 3), sb: Math.min(r._len, b + 3), W });
    }
  }
  // grille de points d'axe des tabliers (pour couper les parapets de quai au droit des ponts)
  const dgrid = new Map(), DC = 16;
  const dkey = (x, z) => (Math.floor(x / DC) + 2048) * 4096 + (Math.floor(z / DC) + 2048);
  for (const d of decks) {
    for (let s = d.sa - 6; s <= d.sb + 6; s += 1.5) {
      net.pointAt(d.r, Math.max(0, Math.min(d.r._len, s)), 0, o);
      const k = dkey(o.x, o.z); let a = dgrid.get(k); if (!a) dgrid.set(k, (a = [])); a.push(o.x, o.z, d.W);
    }
  }
  function nearDeck(x, z, pad) {
    for (let ix = -1; ix <= 1; ix++) for (let iz = -1; iz <= 1; iz++) {
      const a = dgrid.get(dkey(x + ix * DC, z + iz * DC)); if (!a) continue;
      for (let i = 0; i < a.length; i += 3) { const lim = a[i + 2] + pad; const dx = a[i] - x, dz = a[i + 1] - z; if (dx * dx + dz * dz < lim * lim) return true; }
    }
    return false;
  }

  // ---------- 1 bis. tabliers jumeaux (deux chaussées parallèles d'un même ouvrage : Alma, Bir-Hakeim, Catalans...)
  // Pour chaque côté de chaque tablier, échantillonné tous les TS m : y a-t-il, vers l'extérieur, l'axe d'un autre
  // tablier parallèle à moins de W1 + W2 + TGAP ? Ce côté est alors « intérieur » : ni parapet, ni corniche, ni
  // ouvrage de rive ; l'espace entre les deux tabliers est comblé (dalle + couverture nearDeck).
  const TS = 1.5, TGAP = 6;
  const agrid = new Map(); // points d'axe : x, z, indice du tablier, dx, dz
  decks.forEach((d, id) => {
    d.id = id;
    for (let s = d.sa - 3; s <= d.sb + 3; s += 1.5) {
      net.pointAt(d.r, Math.max(0, Math.min(d.r._len, s)), 0, o);
      const k = dkey(o.x, o.z); let a = agrid.get(k); if (!a) agrid.set(k, (a = [])); a.push(o.x, o.z, id, o.dx, o.dz);
    }
  });
  const pL = { _k: 0 };
  for (const d of decks) {
    const r = d.r, n = Math.max(1, Math.ceil((d.sb - d.sa) / TS));
    d.inner = { 1: new Array(n + 1).fill(null), [-1]: new Array(n + 1).fill(null) };
    for (let k = 0; k <= n; k++) {
      const s = d.sa + ((d.sb - d.sa) * k) / n;
      net.pointAt(r, s, 0, o); net.pointAt(r, s, 1, pL);
      let lx = pL.x - o.x, lz = pL.z - o.z; const ll = Math.hypot(lx, lz) || 1; lx /= ll; lz /= ll; // normale gauche
      for (const sg of [1, -1]) {
        const nx = lx * sg, nz = lz * sg; let best = null;
        const reach = d.W + 14 + TGAP, cr = Math.ceil(reach / DC);
        for (let ix = -cr; ix <= cr; ix++) for (let iz = -cr; iz <= cr; iz++) {
          const a = agrid.get(dkey(o.x + ix * DC, o.z + iz * DC)); if (!a) continue;
          for (let i = 0; i < a.length; i += 5) {
            if (a[i + 2] === d.id || decks[a[i + 2]].r === r) continue; // les branches d'une même route (boucle) ne sont pas des jumelles
            if (Math.abs(a[i + 3] * o.dx + a[i + 4] * o.dz) < 0.8) continue; // pas parallèle
            const qx = a[i] - o.x, qz = a[i + 1] - o.z, proj = qx * nx + qz * nz, lat = Math.abs(qx * o.dx + qz * o.dz);
            const WB = decks[a[i + 2]].W;
            if (lat > 2 || proj < 1 || proj > d.W + WB + TGAP) continue;
            if (!best || proj < best.proj) best = { proj, WB, id: a[i + 2] };
          }
        }
        d.inner[sg][k] = best;
      }
    }
    d.innerAt = (sg, s) => { const a = d.inner[sg]; const k = Math.round(((s - d.sa) / (d.sb - d.sa || 1)) * (a.length - 1)); return a[Math.max(0, Math.min(a.length - 1, k))]; };
  }
  /**
   * (x, z) est-il dans l'emprise d'un tablier, entre ses deux lignes de parapet (axe des parapets : W - 0,3) ?
   * Contrairement à nearDeck (disques autour des points d'axe), l'emprise s'arrête net au bout du tablier : le parapet
   * de quai va jusqu'au parapet du pont, sans trou à l'angle.
   */
  const sgrid = new Map(); // points d'axe de sa à sb (bornes comprises) : x, z, W, dx, dz, borne (-1 début, 1 fin, 0)
  const sPush = (x, z, W, dx, dz, f, e = 0) => { const kk = dkey(x, z); let a = sgrid.get(kk); if (!a) sgrid.set(kk, (a = [])); a.push(x, z, W, dx, dz, f, e); };
  for (const d of decks) {
    // l'emprise s'arrête net à sa et sb (le parapet du pont s'y arrête aussi), sauf :
    //  - au bout de la route (route qui commence ou finit au-dessus de l'eau ou à moins de 3 m du bord : Pont au Change,
    //    Pont au Double) : prolongée de 3 m dans l'axe, comme la marge sa = a - 3 d'un tablier ordinaire ;
    //  - entre deux tabliers successifs d'une même route séparés par une pile de moins de 12 m (Pont Vieux de la
    //    Daurade) : l'emprise est continue sur la pile.
    const next = decks.find((e) => e.r === d.r && e.sa > d.sb - 0.01 && e.sa - d.sb < 12);
    const prev = decks.find((e) => e.r === d.r && e.sb < d.sa + 0.01 && d.sa - e.sb < 12);
    const extA = d.sa <= 0.01, extB = d.sb >= d.r._len - 0.01;
    const sEnd = next ? next.sa : d.sb, n2 = Math.max(1, Math.ceil((sEnd - d.sa) / 1.2));
    for (let k = 0; k <= n2; k++) {
      net.pointAt(d.r, d.sa + ((sEnd - d.sa) * k) / n2, 0, o);
      sPush(o.x, o.z, d.W, o.dx, o.dz, k === 0 && !extA && !prev ? -1 : k === n2 && !extB && !next ? 1 : 0, o.e || 0);
    }
    for (const sg of [-1, 1]) {
      if (!(sg < 0 ? extA : extB)) continue;
      net.pointAt(d.r, sg < 0 ? 0 : d.r._len, 0, o);
      for (const e of [1.2, 2.4, 3]) sPush(o.x + sg * o.dx * e, o.z + sg * o.dz * e, d.W, o.dx, o.dz, e === 3 ? sg : 0, o.e || 0);
    }
  }
  // maxE : ne compter que les tabliers à moins de maxE m au-dessus du sol (un tablier autoroutier perché à 6 m au-dessus
  // du quai ne remplace pas le parapet du quai : on passe dessous à pied, Pont de l'Embouchure)
  function inDeckStrip(x, z, maxE = Infinity) {
    for (let ix = -1; ix <= 1; ix++) for (let iz = -1; iz <= 1; iz++) {
      const a = sgrid.get(dkey(x + ix * DC, z + iz * DC)); if (!a) continue;
      for (let i = 0; i < a.length; i += 7) {
        if (a[i + 6] > maxE) continue;
        const qx = x - a[i], qz = z - a[i + 1], al = qx * a[i + 3] + qz * a[i + 4];
        if (al > 0.7 || al < -0.7 || (a[i + 5] < 0 && al < -0.1) || (a[i + 5] > 0 && al > 0.1)) continue; // pas au-delà des bouts du tablier
        const lat = Math.abs(qx * a[i + 4] - qz * a[i + 3]);
        if (lat < a[i + 2] - 0.3) return true;
      }
    }
    return false;
  }
  const ggrid = new Map(); // disques qui couvrent la fente entre deux tabliers jumeaux
  function inGap(x, z) {
    for (let ix = -1; ix <= 1; ix++) for (let iz = -1; iz <= 1; iz++) {
      const a = ggrid.get(dkey(x + ix * DC, z + iz * DC)); if (!a) continue;
      for (let i = 0; i < a.length; i += 3) { const dx = a[i] - x, dz = a[i + 1] - z; if (dx * dx + dz * dz < a[i + 2] * a[i + 2]) return true; }
    }
    return false;
  }
  // bande d'eau sous le couronnement d'un parapet de quai poussé vers le fleuve (laneShift, Rue Saint-Louis-en-l'Île) :
  // disques [x, z, r] de sol praticable, remplis par la passe des quais
  const wgrid = new Map(), walkEnds = [];
  function inWalk(x, z) {
    for (let ix = -1; ix <= 1; ix++) for (let iz = -1; iz <= 1; iz++) {
      const a = wgrid.get(dkey(x + ix * DC, z + iz * DC)); if (!a) continue;
      for (let i = 0; i < a.length; i += 3) { const dx = a[i] - x, dz = a[i + 1] - z; if (dx * dx + dz * dz < a[i + 2] * a[i + 2]) return true; }
    }
    return false;
  }
  /** Sol praticable au niveau du sol au-dessus de l'eau : couverture d'un tablier, fente entre jumeaux, bande sous couronnement. */
  const walkCover = (x, z) => nearDeck(x, z, 0) || inGap(x, z) || inWalk(x, z);
  // fente entre deux tabliers jumeaux : couverte (eau => sol praticable) une seule fois, par le tablier d'indice le plus bas
  const gapSlabs = [];
  // germes du relevé du bord libre (3 quater) : x, z, demi-côté de la zone, tablier
  const rimSeeds = [];
  for (const d of decks) {
    for (const sg of [1, -1]) {
      const a = d.inner[sg], n = a.length - 1;
      for (let k = 0; k <= n; k++) {
        const t = a[k]; if (!t || t.id < d.id) continue;
        const s = d.sa + ((d.sb - d.sa) * k) / n, gap = t.proj - d.W - t.WB;
        if (gap > -0.5) { net.pointAt(d.r, s, sg * (d.W + gap / 2), o); const kk = dkey(o.x, o.z), rad = Math.max(1, gap / 2 + 1); let g = dgrid.get(kk); if (!g) dgrid.set(kk, (g = [])); g.push(o.x, o.z, rad); let h = ggrid.get(kk); if (!h) ggrid.set(kk, (h = [])); h.push(o.x, o.z, rad); if (!(a[k - 1] && a[k - 1].id === t.id) || !(a[k + 1] && a[k + 1].id === t.id)) rimSeeds.push(o.x, o.z, rad + 2, d); }
        if (k < n && a[k + 1] && a[k + 1].id === t.id) gapSlabs.push([d, sg, s, d.sa + ((d.sb - d.sa) * (k + 1)) / n, t, a[k + 1]]);
      }
    }
  }
  /** Le point (x, z) d'un parapet de tablier est-il sur la chaussée (2) ou le trottoir (1) d'une AUTRE route du même niveau, ou ni l'un ni l'autre (0) ? */
  function onOtherRoad(x, z, r, lv, s, tol, ign = -1) {
    // la route elle-même compte comme « autre » loin de l'abscisse s (boucle, épingle : l'autre branche passe là)
    const opt = { selfS: s, selfTol: tol };
    for (const p of [0.3, 0.7, 1.2, 2.2, 3.2, 4.4]) {
      const ri = net.insideOther(x, z, p, r._i, ign, -1, false, lv, opt); // prolongements compris (plus larges que le tablier)
      // à moins de 0,7 m des voies d'une autre chaussée, la collision du parapet (±0,32) mordrait dessus : chaussée
      if (ri >= 0) return p <= 0.7 ? 2 : p <= (roads[ri]._sw || 0) + 0.35 ? 1 : 0;
    }
    return 0;
  }
  /** Abscisse s et direction (dx, dz) de la route r au plus près de (x, z). */
  function roadNearest(r, x, z) {
    let bd = Infinity, bx = 1, bz = 0, bs = 0;
    for (let k = 0; k + 1 < r.points.length; k++) {
      const a = r.points[k], b = r.points[k + 1], ex = b[0] - a[0], ez = b[1] - a[1], l2 = ex * ex + ez * ez; if (l2 < 1e-6) continue;
      let t = ((x - a[0]) * ex + (z - a[1]) * ez) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = a[0] + ex * t - x, pz = a[1] + ez * t - z, d2 = px * px + pz * pz;
      if (d2 < bd) { bd = d2; const l = Math.sqrt(l2); bx = ex / l; bz = ez / l; bs = r._cum[k] + l * t; }
    }
    return [bx, bz, bs];
  }
  const oC = { _k: 0 };
  /**
   * Une voie FRANCHIT-elle le bord de quai (direction (dx, dz)) en (x, z) ? Il faut que son AXE passe de la terre à
   * l'eau tout près d'ici (chaussée ou passerelle qui part sur le fleuve). Une rue qui s'arrête au quai (son bout et ses
   * trottoirs touchent le bord, carrefour de tête de pont) ne le franchit pas, une voie qui le longe (promenade, quai
   * bas) non plus (voies d'une chaussée qui débordent sur le bord : laneShift).
   */
  function roadCrossesEdge(x, z, dx, dz) {
    const segs = net.segmentsNear(x, z, 0.6, 0), seen = new Set();
    for (const sg of segs) {
      const ri = sg[6]; if (seen.has(ri)) continue; seen.add(ri);
      const r = roads[ri], [rx, rz, s0] = roadNearest(r, x, z);
      if (Math.abs(rx * dx + rz * dz) >= 0.75) continue; // la longe
      const span = r._hw + (r._sw || 0) + 4; let wet = false, dry = false;
      for (let k = -span - 1; k <= span + 1 && !(wet && dry); k += 1) {
        // pas de 1 m, plus les bouts de la route s'ils tombent dans la fenêtre
        const s = k > span ? Math.min(r._len, s0 + span) : k < -span ? Math.max(0, s0 - span) : s0 + k; if (s < 0 || s > r._len) continue;
        net.pointAt(r, s, 0, oC);
        if (masks.isRiver(oC.x, oC.z)) wet = true; else dry = true;
      }
      if (wet && dry) return true;
    }
    return false;
  }
  /**
   * Parapet de quai au point (x, z), (nx, nz) vers la terre : de combien faut-il le pousser vers l'eau pour que sa
   * collision (±0,32) reste hors des voies d'une chaussée carrossable qui longe le quai (voies qui débordent sur le bord,
   * Rue Saint-Louis-en-l'Île) ? 0 si rien ne gêne, Infinity si ce n'est pas possible (≤ 1,6 m) : pas de parapet.
   */
  /** Une autre chaussée carrossable prolonge-t-elle la route r à son bout p ? */
  const continued = (r, p) => net.segmentsNear(p[0], p[1], 0.5, 0).some((sg) => sg[6] !== r._i && !roads[sg[6]]._ped);
  function laneShift(x, z, nx, nz) {
    let sh = 0;
    for (const sg of net.segmentsNear(x, z, 0.7, 0)) {
      const r = roads[sg[6]]; if (r._ped) continue;
      const ex = sg[2] - sg[0], ez = sg[3] - sg[1], l2 = ex * ex + ez * ez || 1;
      let t = ((x - sg[0]) * ex + (z - sg[1]) * ez) / l2;
      // au-delà du BOUT de la route (arrondi de fin de chaussée, carrefour de tête de pont) : c'est la rue qui la
      // prolonge (le tablier, plus étroit) qui décide, pas l'arrondi
      const p0 = r.points[0], pN = r.points[r.points.length - 1];
      const beyond = (t < 0 ? -t : t - 1) * Math.sqrt(l2); // à plus de 0,5 m au-delà du bout (le raccord de deux tronçons d'une même rue reste de la chaussée)
      // (seulement si une autre chaussée prolonge ce bout : l'arrondi d'une impasse au bord de l'eau, Chemin de Halage,
      // est de la chaussée, le parapet n'y entre pas)
      if (beyond > 0.5 && ((t < 0 && Math.abs(sg[0] - p0[0]) + Math.abs(sg[1] - p0[1]) < 0.05 && continued(r, p0)) || (t > 1 && Math.abs(sg[2] - pN[0]) + Math.abs(sg[3] - pN[1]) < 0.05 && continued(r, pN)))) continue;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = x - (sg[0] + ex * t), qz = z - (sg[1] + ez * t), d = Math.hypot(qx, qz), need = sg[4] + 0.7 - d;
      if (need <= 0) continue;
      const dot = d > 1e-3 ? -(qx * nx + qz * nz) / d : 0; // la poussée vers l'eau éloigne-t-elle de l'axe ?
      if (dot < 0.5) return Infinity;
      sh = Math.max(sh, need / dot);
    }
    return sh > 1.6 ? Infinity : sh;
  }

  /** Préfiltre de laneShift : des voies carrossables passent-elles à moins de 0,7 m de (x, z) ? */
  const wantShift = (x, z) => net.segmentsNear(x, z, 0.7, 0).some((sg) => !roads[sg[6]]._ped);

  /** Chaussée la plus haute SOUS le plan d'eau passant à moins de 1,5 m de (x, z) (route en tranchée), ou -Infinity. */
  function underRoadTop(x, z) {
    let top = -Infinity;
    for (const lv of [-6.6, -11]) for (const sg of net.segmentsNear(x, z, 1.5, lv)) {
      const r = roads[sg[6]], e = net.eleAt(r, roadNearest(r, x, z)[2]);
      if (e < WATER_LEVEL && e > top) top = e;
    }
    return top;
  }

  // ---------- 2. quais : mur, couronnement, parapet (+ collision) — et berges basses en contrebas
  const probe = Math.max(3, masks.texel * 1.7);
  const parapetLines = []; // axes des parapets VISIBLES (quai, tablier) : ax, az, bx, bz, cote du haut
  const addParapetBox = (ax, az, bx, bz, bottom = -Infinity, top = PARAPET_H + 0.6) => {
    const len = Math.hypot(bx - ax, bz - az); if (len < 0.3) return;
    collision.addBox({ x: (ax + bx) / 2, z: (az + bz) / 2, hw: len / 2 + 0.15, hd: 0.32, rot: Math.atan2(-(bz - az), bx - ax), bottom, top, tag: 'parapet' });
    parapetLines.push(ax, az, bx, bz, top);
  };
  /** Mur de collision mince entre deux points, actif seulement pour ce qui est sous `top` (berge) ou partout (top = Infinity). */
  const addWallBox = (ax, az, bx, bz, top, hd = 0.25) => {
    const len = Math.hypot(bx - ax, bz - az); if (len < 0.2) return;
    collision.addBox({ x: (ax + bx) / 2, z: (az + bz) / 2, hw: len / 2 + 0.1, hd, rot: Math.atan2(-(bz - az), bx - ax), top, tag: 'parapet' });
  };
  /**
   * Bord de berge côté fleuve (ou about) : la boîte arrête ce qui est SUR la berge (top Y_B + 2,2). Hors de la couverture
   * d'un tablier, rien de légitime ne se tient au niveau du sol au-dessus de ce bord (c'est l'eau) : la boîte monte alors
   * au-dessus d'un parapet, pour qu'on ne tombe pas de 3 m sur la berge depuis le niveau du sol (poche de berge sous le
   * Pont de l'Embouchure). Sous un tablier (couverture), la berge passe dessous : boîte basse.
   */
  const addBergeEdgeBox = (ax, az, bx, bz) => {
    const len = Math.hypot(bx - ax, bz - az); if (len < 0.2) return;
    const m = Math.max(1, Math.ceil(len / 0.5)), hi = new Uint8Array(m);
    for (let i = 0; i < m; i++) { const t = (i + 0.5) / m, x = ax + (bx - ax) * t, z = az + (bz - az) * t; hi[i] = nearDeck(x, z, 0.4) || inGap(x, z) ? 0 : 1; }
    for (let i0 = 0; i0 < m;) {
      let i1 = i0 + 1; while (i1 < m && hi[i1] === hi[i0]) i1++;
      const t0 = i0 / m, t1 = i1 / m, top = hi[i0] ? Y_GROUND + PARAPET_H + 0.6 : Y_B + 2.2; i0 = i1;
      addWallBox(ax + (bx - ax) * t0, az + (bz - az) * t0, ax + (bx - ax) * t1, az + (bz - az) * t1, top, 0.3);
    }
  };
  const B = ctx.BOUNDS, CL = 140;
  const outside = (p, cl = CL) => p[0] < B.minX - cl || p[0] > B.maxX + cl || p[1] < B.minZ - cl || p[1] > B.maxZ + cl;
  // --- lacs et mares (banlieue) : groupes de polygones voisins qui ne sont PAS un cours d'eau. Un cours d'eau sort de
  // l'emprise de la carte (le fleuve) ou prolonge un canal (pont-canal : morceau de fleuve isolé au-dessus d'une route
  // en tranchée). Les autres plans d'eau, quelle que soit leur taille, n'ont pas de quai maçonné : berge de terre
  // calée sur le relief local (baseHeightAt) et simple clôture de bois. L'eau reste à WATER_LEVEL (contrat isRiver).
  const ponds = stillWaters(masks.riverPolys, B, ctx.worldData.waterways);
  const quayPolys = [...masks.riverPolys.filter((p) => !ponds.has(p)), ...masks.islands];
  const islandSet = new Set(masks.islands);

  // --- où y a-t-il une berge basse ? tronçons réels (pois.paths riverbank) sinon repli par plages de longitude
  const Y_B = WATER_LEVEL + 1, BW = 9;                       // niveau et largeur de la promenade basse
  const bankPaths = (Array.isArray(ctx.worldData.pois?.paths) ? ctx.worldData.pois.paths : []).filter((p) => p && p.riverbank && Array.isArray(p.points) && p.points.length >= 2);
  const bankGrid = new Map(), BG = 40, bgk = (x, z) => (Math.floor(x / BG) + 2048) * 4096 + Math.floor(z / BG) + 2048;
  for (const p of bankPaths) for (let i = 0; i + 1 < p.points.length; i++) {
    const a = p.points[i], b = p.points[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / 6));
    for (let k = 0; k <= n; k++) { const x = a[0] + ((b[0] - a[0]) * k) / n, z = a[1] + ((b[1] - a[1]) * k) / n, key = bgk(x, z); let arr = bankGrid.get(key); if (!arr) bankGrid.set(key, (arr = [])); arr.push(x, z); }
  }
  const RB = profile.bankFallback?.right || [], LB = profile.bankFallback?.left || [];
  function wantBank(x, z, nz) {
    if (bankPaths.length) {
      for (let ix = -1; ix <= 1; ix++) for (let iz = -1; iz <= 1; iz++) { const arr = bankGrid.get(bgk(x + ix * BG, z + iz * BG)); if (!arr) continue; for (let i = 0; i < arr.length; i += 2) if ((arr[i] - x) ** 2 + (arr[i + 1] - z) ** 2 < 30 * 30) return true; }
      return false;
    }
    const rng = nz < -0.25 ? RB : nz > 0.25 ? LB : []; for (const [a, b] of rng) if (x > a && x < b) return true; return false;
  }

  // --- pré-passe : pièces de rive (≤ 8 m) dans l'ordre de chaque polygone
  const polyPieces = [];
  for (const poly of quayPolys) {
    const pcs = [], isl = islandSet.has(poly);
    // îles : polygone fini, entièrement bordé de quais même s'il dépasse un peu l'emprise (pointe de l'île aux Cygnes)
    const ocl = isl ? 600 : CL;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if ((outside(a, ocl) && outside(b, ocl)) || L < 0.5) { pcs.push(null); continue; }
      const dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L, m = Math.max(1, Math.ceil(L / 8));
      for (let k = 0; k < m; k++) {
        const t0 = k / m, t1 = (k + 1) / m;
        const ax = a[0] + (b[0] - a[0]) * t0, az = a[1] + (b[1] - a[1]) * t0, bx = a[0] + (b[0] - a[0]) * t1, bz = a[1] + (b[1] - a[1]) * t1;
        const mx = (ax + bx) / 2, mz = (az + bz) / 2;
        let nx = -dz, nz = dx;
        let wP = masks.isRiver(mx + nx * probe, mz + nz * probe), wM = masks.isRiver(mx - nx * probe, mz - nz * probe);
        if (wP === wM && wP && isl) { // pointe d'île plus étroite que la sonde : la terre est à l'intérieur du polygone
          const ins = pointInPoly(mx + nx * 0.3, mz + nz * 0.3, poly); wP = !ins; wM = ins;
        }
        if (wP === wM) { pcs.push(null); continue; }
        if (wP) { nx = -nx; nz = -nz; } // (nx,nz) pointe vers la terre
        const pc = { ax, az, bx, bz, mx, mz, nx, nz, dx, dz, len: L / m, u: L * t0, first: k === 0, berge: false, open: false, ua: 0 };
        // berge : donnée réelle proche, assez d'eau devant pour la bande, pas sous un pont (la hauteur du sol est 2D :
        // un même point ne peut pas être à la fois tablier et berge)
        pc.berge = wantBank(mx - nx * 4, mz - nz * 4, nz) && masks.isRiver(mx - nx * (BW + 2), mz - nz * (BW + 2)) && masks.isRiver(mx - nx * BW * 0.5, mz - nz * BW * 0.5);
        pc.under = nearDeck(mx, mz, 3.5) || nearDeck(mx - nx * BW, mz - nz * BW, 3.5); // sous un pont : la berge continue, sans mobilier
        pcs.push(pc);
      }
    }
    polyPieces.push(pcs);
  }
  // --- suites de pièces de berge, lignes extérieures en onglet, rampes et escaliers
  const hq = [];                // quads de la couche de hauteur : ax,az,bx,bz,cx,cz,dx,dz,h0,h1 (h0 côté a-d, h1 côté b-c)
  const bergeLamps = [], runsInfo = [];
  let bergeLen = 0, nRamps = 0, nStairs = 0;
  const STONE_B = [206, 198, 182], PAVE_B = [225, 220, 210];
  for (const pcs of polyPieces) {
    let i = 0;
    while (i < pcs.length) {
      if (!pcs[i] || !pcs[i].berge) { i++; continue; }
      let j = i; while (j + 1 < pcs.length && pcs[j + 1] && pcs[j + 1].berge && Math.hypot(pcs[j + 1].ax - pcs[j].bx, pcs[j + 1].az - pcs[j].bz) < 0.5) j++;
      const run = pcs.slice(i, j + 1); i = j + 1;
      let total = 0; for (const pc of run) { pc.ua = total; total += pc.len; }
      if (total < 30) { for (const pc of run) pc.berge = false; continue; }
      bergeLen += total;
      // points extérieurs en onglet (vers l'eau = -n)
      for (let k = 0; k < run.length; k++) {
        const pc = run[k], pv = run[k - 1], nxn = run[k + 1];
        const mit = (q) => { if (!q) return [-pc.nx, -pc.nz]; let mx = -pc.nx - q.nx, mz = -pc.nz - q.nz; const d = 1 + (pc.nx * q.nx + pc.nz * q.nz); const sc = 1 / Math.max(0.5, d); return [mx * sc, mz * sc]; };
        const m0 = mit(pv), m1 = mit(nxn);
        pc.oax = pc.ax + m0[0] * BW; pc.oaz = pc.az + m0[1] * BW; pc.obx = pc.bx + m1[0] * BW; pc.obz = pc.bz + m1[1] * BW;
      }
      // accès : rampe carrossable (palier = 1 pièce au niveau du quai, puis 34 m à ~9 %) et escalier (9 m)
      const structs = [];
      const place = (k, type) => {
        const pc = run[k]; if (!pc || pc.open) return false;
        const L = type === 'ramp' ? 34 : 9; if (pc.ua + pc.len + L > total - 4) return false;
        // toute l'emprise de l'ouvrage (palier + rampe ou escalier) doit être loin des ponts et des chaussées
        for (let q = k; q < run.length && run[q].ua < pc.ua + pc.len + L; q++) {
          const p = run[q];
          if (p.open || nearDeck(p.mx, p.mz, 14) || nearDeck(p.mx - p.nx * BW * 0.5, p.mz - p.nz * BW * 0.5, 4) || net.roadAtPad(p.mx + p.nx * 0.3, p.mz + p.nz * 0.3, 0.6, false)) return false;
          // bande de l'ouvrage sur la pièce (bord du quai -> onglet) convexe : à un coude vif, l'onglet déborde la
          // pièce et son quad se croise (« papillon ») : trous dans la hauteur du palier et de la rampe, muret qui ne suit
          // plus leur bord, chute de 2,4 m de la rampe sur la berge (Paris, 1043,5 ; 821)
          const f = (type === 'ramp' ? 5.6 : 2.6) / BW; // bande de l'ouvrage seule (la berge au-delà, en contrebas, peut déborder : la plus haute l'emporte)
          if (!convexQuad(p.ax, p.az, p.bx, p.bz, p.bx + (p.obx - p.bx) * f, p.bz + (p.obz - p.bz) * f, p.ax + (p.oax - p.ax) * f, p.az + (p.oaz - p.az) * f)) return false;
        }
        pc.open = true; structs.push({ type, s0: pc.ua, land: pc.len, len: L, w: type === 'ramp' ? 5.6 : 2.6 }); if (type === 'ramp') nRamps++; else nStairs++; return true; };
      if (total >= 62) { for (let k = 1; k < run.length && !place(k, 'ramp'); k++); }
      for (let u = 190; u < total - 60; u += 180) { const k = run.findIndex((pc) => pc.ua >= u); if (k > 0) for (let q = k; q < Math.min(run.length, k + 4) && !place(q, (Math.round(u / 180) % 2) ? 'stairs' : 'ramp'); q++); }
      // berge plus courte, ou dont aucune rive droite ne porte une rampe de 34 m : au moins un escalier
      if (total >= 40 && !structs.length) for (let k = 1; k < run.length && !place(k, 'stairs'); k++);
      const hAt = (u) => { for (const st of structs) { if (u >= st.s0 - 1e-3 && u <= st.s0 + st.land + st.len + 1e-3) return [u <= st.s0 + st.land ? 0 : Y_B * ((u - st.s0 - st.land) / st.len), st]; } return [Y_B, null]; };
      runsInfo.push({ x: run[0].ax, z: run[0].az, len: Math.round(total), structs: structs.length });
      for (const pc of run) {
        // sous-segments : coupures aux limites des ouvrages
        const cuts = [pc.ua, pc.ua + pc.len];
        for (const st of structs) for (const c of [st.s0, st.s0 + st.land, st.s0 + st.land + st.len]) if (c > pc.ua + 0.05 && c < pc.ua + pc.len - 0.05) cuts.push(c);
        cuts.sort((p, q) => p - q);
        const bld = surf.at(pc.mx, pc.mz);
        const P = (u, f) => { const t = (u - pc.ua) / pc.len, ix = pc.ax + (pc.bx - pc.ax) * t, iz = pc.az + (pc.bz - pc.az) * t, ox = pc.oax + (pc.obx - pc.oax) * t, oz = pc.oaz + (pc.obz - pc.oaz) * t; return [ix + (ox - ix) * f, iz + (oz - iz) * f]; };
        for (let c = 0; c + 1 < cuts.length; c++) {
          const u0 = cuts[c], u1 = cuts[c + 1], um = (u0 + u1) / 2;
          const [, st] = hAt(um); const h0 = st ? hAt(u0 + 1e-3)[0] : Y_B, h1 = st ? hAt(u1 - 1e-3)[0] : Y_B;
          const fw = st ? st.w / BW : 0;
          const a0 = P(u0, 0), b0 = P(u1, 0), a1 = P(u0, 1), b1 = P(u1, 1);
          if (st) {
            const am = P(u0, fw), bm = P(u1, fw);
            // rampe / palier / escalier (bande intérieure) + mur de soutènement côté fleuve
            bld.flatQuad([a0[0], h0 + 0.01, a0[1]], [b0[0], h1 + 0.01, b0[1]], [bm[0], h1 + 0.01, bm[1]], [am[0], h0 + 0.01, am[1]], L_PAVE, 1, PAVE_B);
            hq.push(a0[0], a0[1], b0[0], b0[1], bm[0], bm[1], am[0], am[1], h0, h1);
            bld.wall(am[0], am[1], bm[0], bm[1], Y_B, h0, Y_B, h1, -pc.nx, -pc.nz, L_STONE, STONE_B, u0);
            if (Math.max(h0, h1) > Y_B + 0.4) { bld.prism(am[0], am[1], bm[0], bm[1], 0.35, h0, h1, 0.85, L_STONE, STONE_B, true); addWallBox(am[0], am[1], bm[0], bm[1], Math.max(h0, h1) + 1, 0.2); } // muret : bloque jusqu'à 1 m au-dessus de la rampe, pas au-delà (tablier, quai)
            if (st.type === 'stairs' && u0 >= st.s0 + st.land - 0.01) { // marches visibles (la hauteur praticable reste une pente)
              const nS = Math.round((h0 - h1) / 0.17), cm = P(u0, fw / 2), dm = P(u1, fw / 2);
              for (let q = 0; q < nS; q++) { const t = (q + 0.5) / nS; box2(cm[0] + (dm[0] - cm[0]) * t, cm[1] + (dm[1] - cm[1]) * t, pc.dx, pc.dz, (u1 - u0) / nS, st.w, h0 + (h1 - h0) * ((q + 1) / nS), (h0 - h1) / nS + 0.02, L_PLAIN, [214, 208, 196]); }
            }
            // mur d'about du palier (côté début de berge)
            if (Math.abs(u0 - st.s0) < 0.01) { bld.wall(a0[0], a0[1], am[0], am[1], Y_B, 0, Y_B, 0, -pc.dx, -pc.dz, L_STONE, STONE_B, 0); addWallBox(a0[0], a0[1], am[0], am[1], 1, 0.2); bld.prism(a0[0], a0[1], am[0], am[1], 0.35, 0, 0, 0.85, L_STONE, STONE_B, true); }
            bld.flatQuad([am[0], Y_B, am[1]], [bm[0], Y_B, bm[1]], [b1[0], Y_B, b1[1]], [a1[0], Y_B, a1[1]], L_PAVE, 1, PAVE_B);
            hq.push(am[0], am[1], bm[0], bm[1], b1[0], b1[1], a1[0], a1[1], Y_B, Y_B);
          } else {
            bld.flatQuad([a0[0], Y_B, a0[1]], [b0[0], Y_B, b0[1]], [b1[0], Y_B, b1[1]], [a1[0], Y_B, a1[1]], L_PAVE, 1, PAVE_B);
            hq.push(a0[0], a0[1], b0[0], b0[1], b1[0], b1[1], a1[0], a1[1], Y_B, Y_B);
          }
          // bord de quai côté fleuve : mur, bordure de pierre, collision basse (on ne roule pas dans la Seine)
          bld.wall(a1[0], a1[1], b1[0], b1[1], -6.5, Y_B, -6.5, Y_B, -pc.nx, -pc.nz, L_STONE, STONE_B, u0);
          const e0 = P(u0, 0.965), e1 = P(u1, 0.965);
          bld.prism(e0[0], e0[1], e1[0], e1[1], 0.5, Y_B, Y_B, 0.22, L_PLAIN, COPING, false);
          addBergeEdgeBox(e0[0], e0[1], e1[0], e1[1]);
        }
        // mur de fond (pied du mur de quai) : infranchissable depuis la berge, y compris là où le parapet est ouvert
        // boîte entièrement côté terre (0 à 1,2 m du bord) : un joueur de la berge qui y pénètre est toujours repoussé vers la berge
        addWallBox(pc.ax + pc.nx * 0.6, pc.az + pc.nz * 0.6, pc.bx + pc.nx * 0.6, pc.bz + pc.nz * 0.6, -0.6, 0.6);
        // anneaux d'amarrage et échelles sur le mur de quai, bollards, bancs, lampadaires
        const k8 = Math.round(pc.ua / 8);
        box2(pc.mx - pc.nx * 0.06, pc.mz - pc.nz * 0.06, pc.dx, pc.dz, 0.32, 0.1, Y_B + 1.25, 0.3, L_PLAIN, [38, 36, 34]);
        if (k8 % 9 === 4) for (const o of [-0.25, 0.25]) box2(pc.mx + pc.dx * o - pc.nx * 0.08, pc.mz + pc.dz * o - pc.nz * 0.08, pc.dx, pc.dz, 0.06, 0.08, Y_B, 2.9, L_PLAIN, [40, 40, 42]);
        const em = P(pc.ua + pc.len / 2, 0.93); box2(em[0], em[1], pc.dx, pc.dz, 0.34, 0.34, Y_B + 0.2, 0.42, L_PLAIN, [32, 34, 36]);
        const [hm, stm] = hAt(pc.ua + pc.len / 2);
        if (!stm && !pc.under && k8 % 5 === 2) { const q = P(pc.ua + pc.len / 2, 0.08); bergeLamps.push(q[0], Y_B, q[1]); }
        if (!stm && !pc.under && k8 % 6 === 0) { const q = P(pc.ua + pc.len / 2, 0.14); box2(q[0], q[1], pc.dx, pc.dz, 1.9, 0.45, Y_B + 0.4, 0.07, L_PLAIN, [120, 88, 54]); box2(q[0] + pc.nx * 0.2, q[1] + pc.nz * 0.2, pc.dx, pc.dz, 1.9, 0.06, Y_B + 0.45, 0.42, L_PLAIN, [120, 88, 54]); for (const o of [-0.8, 0.8]) box2(q[0] + pc.dx * o, q[1] + pc.dz * o, pc.dx, pc.dz, 0.08, 0.42, Y_B, 0.42, L_PLAIN, [40, 44, 42]); }
        void hm;
      }
      // abouts de la berge (mur + collision)
      for (const [pc, end] of [[run[0], 0], [run[run.length - 1], 1]]) {
        const ix = end ? pc.bx : pc.ax, iz = end ? pc.bz : pc.az, ox = end ? pc.obx : pc.oax, oz = end ? pc.obz : pc.oaz;
        surf.at(ix, iz).wall(ix, iz, ox, oz, -6.5, Y_B, -6.5, Y_B, end ? pc.dx : -pc.dx, end ? pc.dz : -pc.dz, L_STONE, STONE_B, 0);
        addBergeEdgeBox(ix, iz, ox, oz);
      }
    }
  }
  /** Quad a-b-c-d convexe et non dégénéré (les quatre angles tournent dans le même sens, pas aplati) ? */
  function convexQuad(ax, az, bx, bz, cx, cz, dx, dz) {
    const c1 = (bx - ax) * (cz - bz) - (bz - az) * (cx - bx), c2 = (cx - bx) * (dz - cz) - (cz - bz) * (dx - cx);
    const c3 = (dx - cx) * (az - dz) - (dz - cz) * (ax - dx), c4 = (ax - dx) * (bz - az) - (az - dz) * (bx - ax);
    return ((c1 > 0 && c2 > 0 && c3 > 0 && c4 > 0) || (c1 < 0 && c2 < 0 && c3 < 0 && c4 < 0)) && Math.abs(c1 + c3) > 1;
  }
  function box2(x, z, dx, dz, len, w, y0, h, layer, col) { surf.at(x, z).prism(x - dx * len / 2, z - dz * len / 2, x + dx * len / 2, z + dz * len / 2, w, y0, y0, h, layer, col, true); }

  // --- couche de hauteur (contrat v4) : grille de quads, rejet immédiat hors de l'emprise des berges, aucune allocation
  const HQ = new Float32Array(hq), nQ = HQ.length / 10, HC = 12;
  let hx0 = Infinity, hx1 = -Infinity, hz0 = Infinity, hz1 = -Infinity;
  for (let q = 0; q < nQ; q++) for (let k = 0; k < 8; k += 2) { const x = HQ[q * 10 + k], z = HQ[q * 10 + k + 1]; if (x < hx0) hx0 = x; if (x > hx1) hx1 = x; if (z < hz0) hz0 = z; if (z > hz1) hz1 = z; }
  const gw = nQ ? Math.floor((hx1 - hx0) / HC) + 1 : 0, gh = nQ ? Math.floor((hz1 - hz0) / HC) + 1 : 0;
  const cellStart = new Int32Array(gw * gh + 1); let cellItems = new Int32Array(0);
  if (nQ) {
    const lists = new Array(gw * gh);
    for (let q = 0; q < nQ; q++) {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let k = 0; k < 8; k += 2) { const x = HQ[q * 10 + k], z = HQ[q * 10 + k + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; }
      for (let cx = Math.floor((x0 - hx0) / HC); cx <= Math.floor((x1 - hx0) / HC); cx++) for (let cz = Math.floor((z0 - hz0) / HC); cz <= Math.floor((z1 - hz0) / HC); cz++) (lists[cz * gw + cx] || (lists[cz * gw + cx] = [])).push(q);
    }
    let n = 0; for (let c = 0; c < gw * gh; c++) { cellStart[c] = n; n += lists[c] ? lists[c].length : 0; } cellStart[gw * gh] = n;
    cellItems = new Int32Array(n); for (let c = 0; c < gw * gh; c++) if (lists[c]) cellItems.set(lists[c], cellStart[c]);
  }
  /**
   * Hauteur de la berge / rampe en (x,z), ou undefined hors des berges. Là où deux quads se recouvrent (onglets d'une
   * pièce de berge et de la rampe voisine), le plus haut l'emporte : le palier ou la rampe, bordés par leur muret, et non
   * la bande de berge en contrebas dont l'onglet déborde dessous (sinon trou de 3 m dans le palier, Paris 1043 ; 820,5).
   */
  function bergeHeight(x, z) {
    if (x < hx0 || x > hx1 || z < hz0 || z > hz1) return undefined;
    const c = Math.floor((z - hz0) / HC) * gw + Math.floor((x - hx0) / HC);
    let best;
    for (let k = cellStart[c], e = cellStart[c + 1]; k < e; k++) {
      const o = cellItems[k] * 10;
      const ax = HQ[o], az = HQ[o + 1], bx = HQ[o + 2], bz = HQ[o + 3], cx = HQ[o + 4], cz = HQ[o + 5], dx = HQ[o + 6], dz = HQ[o + 7];
      const s1 = (bx - ax) * (z - az) - (bz - az) * (x - ax), s2 = (cx - bx) * (z - bz) - (cz - bz) * (x - bx), s3 = (dx - cx) * (z - cz) - (dz - cz) * (x - cx), s4 = (ax - dx) * (z - dz) - (az - dz) * (x - dx);
      if ((s1 >= 0 && s2 >= 0 && s3 >= 0 && s4 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0 && s4 <= 0)) {
        const h0 = HQ[o + 8], h1 = HQ[o + 9]; let h = h0;
        if (h0 !== h1) { const ex = bx - ax, ez = bz - az; let t = ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez); t = t < 0 ? 0 : t > 1 ? 1 : t; h = h0 + (h1 - h0) * t; }
        if (best === undefined || h > best) best = h;
      }
    }
    return best;
  }

  // --- murs de quai, couronnement, parapets
  for (const pcs of polyPieces) {
    let runA = null, runB = null, runShift = 0; // tronçon de parapet en cours (pour fusionner les collisions)
    // collision du parapet de quai : du pied de la berge basse (mur de fond, plus bas) au-dessus du parapet ; une route
    // en tranchée qui passe sous le quai (pont-canal) n'est pas touchée
    const flush = () => { if (runA) addParapetBox(runA[0], runA[1], runB[0], runB[1], Y_QUAY - 2.4); runA = null; };
    for (const pc of pcs) {
      if (!pc) { flush(); continue; }
      if (pc.first) flush();
      const { nx, nz } = pc;
      const bld = surf.at(pc.mx, pc.mz);
      // la pièce est découpée (pas ~0,5 m) en tronçons « libres » et « franchis » : là où un tablier ou une chaussée
      // carrossable FRANCHIT le bord, ni couronnement surélevé ni parapet (le mur de quai s'arrête sous la chaussée) ;
      // ailleurs le parapet court jusqu'au droit du tablier, sans trou entre le quai et le pont.
      // cov : 255 = franchi (ou voies d'une chaussée sur le bord, sans place pour le parapet), sinon poussée du parapet
      // vers l'eau en décimètres (voies d'une chaussée qui longe le quai tout contre le bord), + 100 si une voie recouvre
      // le couronnement
      const m = Math.max(1, Math.ceil(pc.len / 0.5)), cov = new Uint8Array(m);
      for (let i = 0; i < m; i++) {
        const t = (i + 0.5) / m, x = pc.ax + (pc.bx - pc.ax) * t + nx * 0.3, z = pc.az + (pc.bz - pc.az) * t + nz * 0.3;
        if (inGap(x, z) || roadCrossesEdge(x, z, pc.dx, pc.dz)) { cov[i] = 255; continue; }
        const strip = inDeckStrip(x, z, 3);
        // poussée : la plus forte du milieu et des deux bouts de l'échantillon (+0,15 : la boîte déborde au bout)
        const ex = (pc.bx - pc.ax) / pc.len, ez = (pc.bz - pc.az) / pc.len, hs = pc.len / m / 2 + 0.15;
        if (strip && !wantShift(x, z)) { cov[i] = 255; continue; }
        const sh = Math.max(laneShift(x, z, nx, nz), laneShift(x - ex * hs, z - ez * hs, nx, nz), laneShift(x + ex * hs, z + ez * hs, nx, nz)); if (sh === Infinity) { cov[i] = 255; continue; }
        // parapet poussé vers l'eau : c'est à SA place qu'on regarde s'il entre dans l'emprise du tablier (angle avec le
        // parapet du pont, Pont de Sully) ; sinon il s'arrêterait avant, et la chaussée du quai finirait sur l'eau
        if (strip && (sh === 0 || inDeckStrip(x - nx * sh, z - nz * sh, 3))) { cov[i] = 255; continue; }
        // une voie (allée piétonne comprise) recouvre-t-elle le couronnement ? il descend alors sous son revêtement
        const under = !!net.roadAtPad(x + nx * 0.7, z + nz * 0.7, 0.7, false);
        cov[i] = Math.ceil(sh * 10) + (under ? 100 : 0);
      }
      for (let i0 = 0; i0 < m;) {
        let i1 = i0 + 1; while (i1 < m && cov[i1] === cov[i0]) i1++;
        const t0 = i0 / m, t1 = i1 / m, covered = cov[i0] === 255, shift = covered ? 0 : (cov[i0] % 100) / 10, under = !covered && cov[i0] >= 100; i0 = i1;
        const ax = pc.ax + (pc.bx - pc.ax) * t0, az = pc.az + (pc.bz - pc.az) * t0, bx = pc.ax + (pc.bx - pc.ax) * t1, bz = pc.az + (pc.bz - pc.az) * t1;
        const u = pc.u + pc.len * t0;
        const low = covered || shift > 0 || under; // sous une chaussée ou une allée : couronnement au niveau du sol, sous le revêtement
        const yq = low ? Y_GROUND : Y_QUAY, yc = low ? Y_GROUND + 0.006 : Y_QUAY;
        // une route en tranchée passe-t-elle sous ce bord (pont-canal) ? le mur s'arrête 4,8 m au-dessus de sa chaussée
        const ut = Math.max(underRoadTop(ax, az), underRoadTop(bx, bz), underRoadTop((ax + bx) / 2, (az + bz) / 2)), foot = ut === -Infinity ? -6.5 : Math.max(-6.5, ut + 4.8);
        if (foot < yq - 0.3) bld.wall(ax, az, bx, bz, foot, yq, foot, yq, -nx, -nz, L_STONE, QUAY, u);
        // couronnement (déborde un peu sur l'eau, recouvre le bord du sol découpé par le masque) ; sous une chaussée il
        // descend au niveau du sol, sous le revêtement de la route
        const c0 = pc.open ? 0.0 : Math.min(-0.45, 0.3 - shift - 0.3), c1 = 1.7, c2 = 2.4; // parapet poussé vers l'eau : la corniche le porte
        bld.flatQuad([ax + nx * c0, yc, az + nz * c0], [bx + nx * c0, yc, bz + nz * c0], [bx + nx * c1, yc, bz + nz * c1], [ax + nx * c1, yc, az + nz * c1], L_PLAIN, 6, COPING);
        bld.flatQuad([ax + nx * c1, yc, az + nz * c1], [bx + nx * c1, yc, bz + nz * c1], [bx + nx * c2, Y_GROUND + 0.006, bz + nz * c2], [ax + nx * c2, Y_GROUND + 0.006, az + nz * c2], L_SIDEWALK, 4, COPING);
        if (!pc.open && !covered) bld.wall(ax + nx * c0, az + nz * c0, bx + nx * c0, bz + nz * c0, yc - 0.35, yc, yc - 0.35, yc, -nx, -nz, L_PLAIN, COPING, u);
        if (pc.open || covered) { flush(); continue; }
        if (runA && shift !== runShift) flush(); // une boîte par décalage (pas de corde en biais)
        const px = nx * (0.3 - shift), pz = nz * (0.3 - shift);
        if (shift > 0) { // la bande d'eau entre le bord et le parapet poussé est sous le couronnement : sol praticable
          const k = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.5)), off = 0.3 - shift / 2, rad = shift / 2 + 0.3;
          for (let q = 0; q <= k; q++) { const x = ax + ((bx - ax) * q) / k + nx * off, z = az + ((bz - az) * q) / k + nz * off, kk = dkey(x, z); let a = wgrid.get(kk); if (!a) wgrid.set(kk, (a = [])); a.push(x, z, rad); walkEnds.push(x, z); }
        }
        bld.prism(ax + px, az + pz, bx + px, bz + pz, 0.5, yc, yc, PARAPET_H + Y_QUAY - yc, L_STONE, QUAY, true);
        if (!runA) { runA = [ax + px, az + pz]; runShift = shift; }
        runB = [bx + px, bz + pz];
      }
    }
    flush();
  }

  // ---------- 3. ponts
  for (const d of decks) {
    const { r, sa, sb, W } = d, L = sb - sa;
    // ponts célèbres individualisés d'après leur nom
    const nm = r.bridgeName || r.name || '';
    const kind = profile.bridgeKind ? profile.bridgeKind(nm) : 'stone';
    d.kind = kind;
    const metal = kind === 'alex' || kind === 'metal';
    const BR = kind === 'alex' ? [150, 160, 158] : kind === 'metal' ? [78, 92, 88] : kind === 'neuf' ? NEUF : BRIDGE, BL = metal ? L_PLAIN : L_STONE;
    d.BR = BR; d.BL = BL; d.metal = metal;
    // une berge basse passe-t-elle sous ce pont ? alors les arches de rive sont relevées (hauteur libre ≈ 2 m)
    let overBerge = false;
    for (const sq of [sa + 6, sa + 10, sb - 6, sb - 10]) { net.pointAt(r, Math.max(0, Math.min(r._len, sq)), 0, o); if (bergeHeight(o.x, o.z) !== undefined) overBerge = true; }
    const nSpan = kind === 'alex' ? 1 : Math.max(1, Math.round(L / (kind === 'neuf' ? 19 : kind === 'metal' ? 22 : 30))), Ls = L / nSpan, pw = Math.min(kind === 'metal' ? 0.5 : 1.6, Ls * 0.12);
    const Y_PIER = -6.5, Y_SPRING = overBerge ? -1.05 : WATER_LEVEL + 0.5, Y_CROWN = overBerge ? -0.6 : kind === 'alex' ? -0.75 : metal ? -0.6 : -1.0, Y_TOP = Y_GROUND;
    const prof = []; // [s, yBas]
    for (let i = 0; i < nSpan; i++) {
      const s0 = sa + i * Ls;
      prof.push([s0, Y_PIER], [s0 + pw, Y_PIER], [s0 + pw, Y_SPRING]);
      const NA = 12;
      for (let k = 1; k < NA; k++) { const tau = k / NA, c = 2 * tau - 1; prof.push([s0 + pw + (Ls - 2 * pw) * tau, Y_SPRING + (Y_CROWN - Y_SPRING) * Math.sqrt(Math.max(0, 1 - c * c))]); }
      prof.push([s0 + Ls - pw, Y_SPRING], [s0 + Ls - pw, Y_PIER]);
    }
    prof.push([sb, Y_PIER]);
    for (let i = 0; i < prof.length - 1; i++) {
      const [s0, y0] = prof[i], [s1, y1] = prof[i + 1];
      net.pointAt(r, s0, W, o); const lx0 = o.x, lz0 = o.z; net.pointAt(r, s0, -W, o); const rx0 = o.x, rz0 = o.z;
      net.pointAt(r, s1, W, o2); const lx1 = o2.x, lz1 = o2.z; net.pointAt(r, s1, -W, o2); const rx1 = o2.x, rz1 = o2.z;
      const bld = surf.at(lx0, lz0);
      const nx = o2.dz, nz = -o2.dx; // normale gauche
      if (s1 - s0 > 0.01) {
        // tympans jusqu'au tablier (qui peut s'élever : rampe d'un pont autoroutier)
        const e0 = o.e, e1 = o2.e;
        bld.wall(lx0, lz0, lx1, lz1, y0, Y_TOP + e0, y1, Y_TOP + e1, nx, nz, BL, BR, s0);
        bld.wall(rx0, rz0, rx1, rz1, y0, Y_TOP + e0, y1, Y_TOP + e1, -nx, -nz, BL, BR, s0);
      }
      // intrados (ou face de pile si s0 == s1)
      const vertical = s1 - s0 <= 0.01;
      const sl = Math.hypot(s1 - s0, y1 - y0) || 1;
      const ny = vertical ? 0 : -(s1 - s0) / sl, nl = vertical ? (i % 2 ? 1 : -1) : (y1 - y0) / sl;
      const a0 = bld.v(lx0, y0, lz0, 0, s0 + y0, L_STONE, 0, 1, [150, 144, 132], o2.dx * nl, ny, o2.dz * nl);
      const a1 = bld.v(rx0, y0, rz0, 2 * W, s0 + y0, L_STONE, 0, 1, [150, 144, 132], o2.dx * nl, ny, o2.dz * nl);
      const a2 = bld.v(rx1, y1, rz1, 2 * W, s0 + sl + y0, L_STONE, 0, 1, [150, 144, 132], o2.dx * nl, ny, o2.dz * nl);
      const a3 = bld.v(lx1, y1, lz1, 0, s0 + sl + y0, L_STONE, 0, 1, [150, 144, 132], o2.dx * nl, ny, o2.dz * nl);
      bld.idx.push(a0, a1, a2, a0, a2, a3, a0, a2, a1, a0, a3, a2);
    }
    // plancher du tablier sur toute sa largeur, juste sous le sol : bouche les jours que laisseraient les rubans de
    // chaussée (terre-plein central, raccords) et sous lesquels on verrait l'eau
    {
      const nF = Math.max(1, Math.ceil(L / 4));
      for (let k = 0; k < nF; k++) {
        const s0 = sa + (L * k) / nF, s1 = sa + (L * (k + 1)) / nF;
        net.pointAt(r, s0, W, o); const p0 = [o.x, o.z, o.e]; net.pointAt(r, s0, -W, o); const p1 = [o.x, o.z, o.e];
        net.pointAt(r, s1, -W, o); const p2 = [o.x, o.z, o.e]; net.pointAt(r, s1, W, o); const p3 = [o.x, o.z, o.e];
        surf.at(p0[0], p0[1]).flatQuad(...[p0, p1, p2, p3].map((p) => [p[0], Y_GROUND - 0.02 + p[2], p[1]]), L_PAVE, 0, [150, 146, 138]);
      }
    }
    // corniche + parapets (collision)
    const pOff = W - 0.3;
    const cum = r._cum; const brk = [sa];
    for (let k = 0; k < cum.length; k++) if (cum[k] > sa + 0.5 && cum[k] < sb - 0.5) brk.push(cum[k]);
    brk.push(sb);
    for (let i = 0; i < brk.length - 1; i++) {
      const m = Math.max(1, Math.ceil((brk[i + 1] - brk[i]) / 14));
      for (let k = 0; k < m; k++) {
        const s0 = brk[i] + ((brk[i + 1] - brk[i]) * k) / m, s1 = brk[i] + ((brk[i + 1] - brk[i]) * (k + 1)) / m;
        const first = i === 0 && k === 0, lastP = i === brk.length - 2 && k === m - 1;
        const n = Math.max(1, Math.ceil((s1 - s0) / 0.5)); // échantillons ~0,5 m (la boîte déborde de 0,15 m au bout)
        for (const sg of [1, -1]) {
          // tronçons conservés : pas sur le côté intérieur d'un tablier jumeau, pas sur la chaussée ou le trottoir d'une
          // autre route (carrefour de tête de pont, quai, passage piéton), sauf au-dessus de l'eau et à son bord immédiat
          const keep = new Uint8Array(n);
          for (let j = 0; j < n; j++) {
            const s = s0 + ((s1 - s0) * (j + 0.5)) / n;
            // tablier « jumeau » emboîté dans celui-ci (bretelle qui se détache d'une chaussée plus large, Pont de
            // l'Embouchure) : son parapet extérieur est EN DEÇÀ du nôtre, c'est donc nous qui bordons l'eau ; on garde le
            // parapet jusqu'à ce que le sien prenne le relais (sinon trou de plusieurs mètres au-dessus de l'eau)
            const tw = d.innerAt(sg, s); let ign = -1;
            if (tw) { if (tw.proj + tw.WB - 0.3 <= pOff + 0.1) ign = decks[tw.id].r._i; else continue; }
            net.pointAt(r, s, sg * pOff, o);
            const on = onOtherRoad(o.x, o.z, r, o.e, s, 3, ign);
            if (on === 2) { rimSeeds.push(o.x, o.z, 2.5, d); continue; } // dans les voies d'une autre chaussée : jamais de parapet
            if (on === 1) { // sur un trottoir : on garde le parapet au-dessus de l'eau et à son bord immédiat (pas de trou à l'angle du quai)
              const wet = masks.isRiver(o.x, o.z) || masks.isRiver(net.pointAt(r, Math.max(0, s - 1.2), sg * pOff, o2).x, o2.z) || masks.isRiver(net.pointAt(r, Math.min(r._len, s + 1.2), sg * pOff, o2).x, o2.z);
              if (!wet) { rimSeeds.push(o.x, o.z, 2.5, d); continue; }
            }
            keep[j] = 1;
          }
          for (let j0 = 0; j0 < n;) {
            let j1 = j0 + 1; while (j1 < n && keep[j1] === keep[j0]) j1++;
            const ok = keep[j0] === 1, ua = s0 + ((s1 - s0) * j0) / n, ub = s0 + ((s1 - s0) * j1) / n, caps = (first && j0 === 0) || (lastP && j1 === n) || j0 > 0 || j1 < n;
            j0 = j1; if (!ok) continue;
            // le parapet suit l'élévation du tablier (e : 0 au niveau du quai, > 0 sur la rampe d'un pont autoroutier)
            net.pointAt(r, ua + 1e-3, sg * pOff, o); net.pointAt(r, ub - 1e-3, sg * pOff, o2);
            const ea = Y_GROUND + o.e, eb = Y_GROUND + o2.e;
            const bld = surf.at(o.x, o.z);
            if (metal) { bld.prism(o.x, o.z, o2.x, o2.z, 0.1, ea + 1.0, eb + 1.0, 0.1, L_PLAIN, BR, false); bld.prism(o.x, o.z, o2.x, o2.z, 0.06, ea, eb, 0.55, L_PLAIN, BR, false); bld.prism(o.x, o.z, o2.x, o2.z, 0.22, ea, eb, 0.18, L_PLAIN, BR, false); }
            else bld.prism(o.x, o.z, o2.x, o2.z, 0.5, ea, eb, PARAPET_H + 0.1, BL, BR, caps);
            // corniche sous le parapet
            net.pointAt(r, ua + 1e-3, sg * (W + 0.12), o); net.pointAt(r, ub - 1e-3, sg * (W + 0.12), o2);
            bld.prism(o.x, o.z, o2.x, o2.z, 0.3, ea - 0.42, eb - 0.42, 0.4, L_PLAIN, COPING, false);
            net.pointAt(r, ua, sg * pOff, o); net.pointAt(r, ub, sg * pOff, o2);
            const elo = Math.min(o.e, o2.e), ehi = Math.max(o.e, o2.e);
            // n'arrête que ce qui roule sur le tablier (la berge passe dessous). Tablier perché (> 1,5 m : pont autoroutier) :
            // le sol sous le tablier est au niveau du quai et ses tympans le ferment à la vue ; la boîte descend alors jusqu'au
            // quai (sinon on sort à pied de dessous le tablier et on tombe à l'eau, Pont de l'Embouchure), sauf si une
            // chaussée au sol passe là
            const low = elo > 1.5 && !net.segmentsNear((o.x + o2.x) / 2, (o.z + o2.z) / 2, 1, 0).length ? Y_GROUND - 0.5 : elo - 0.6;
            addParapetBox(o.x, o.z, o2.x, o2.z, low, ehi + PARAPET_H + 0.6);
          }
        }
      }
    }
  }
  // ---------- 3 quater. bord libre du sol praticable au-dessus de l'eau
  // La couverture d'un tablier (nearDeck : disques de rayon W autour des points d'axe, de sa - 6 à sb + 6) rend le sol
  // praticable au-dessus du fleuve, au-delà des bouts du tablier compris. Quand ce bout est lui-même au-dessus d'une berge
  // basse ou de l'eau (route qui commence sur le fleuve : pointe du Pont Neuf ; angle entre parapet de quai et parapet de
  // pont), le bord de la couverture n'était arrêté par rien : chute de 3 m sur la berge, ou sortie sur l'eau. Ce bord est
  // relevé sur une grille de 0,5 m autour de chaque bout de tablier (et de chaque bande sous couronnement) ; partout où
  // aucune collision ne l'arrête déjà, il reçoit un parapet (visible, avec sa collision au niveau du sol, que la berge
  // passe dessous).
  const rim = { edges: 0, segs: 0, onRoad: 0, onRoadAt: [], fill: 0, len: 0, at: [] };
  const tRim0 = performance.now();
  {
    const RS = 0.5, cellK = (i, j) => (i + 40000) * 80000 + (j + 40000), state = new Map();
    // 0 : terre (ou rampe de berge au niveau du sol), 1 : sol praticable au-dessus de l'eau, 2 : eau ou berge basse à découvert
    const st = (i, j) => {
      const k = cellK(i, j); let v = state.get(k); if (v !== undefined) return v;
      const x = i * RS, z = j * RS;
      if (!masks.isRiver(x, z)) v = 0; else if (walkCover(x, z)) v = 1; else { const bh = bergeHeight(x, z); v = bh !== undefined && bh > -0.5 ? 0 : 2; }
      state.set(k, v); return v;
    };
    const yC = Y_GROUND + 0.5, regions = [], edges = new Map(); // clé -> [i, j, di, dj, deck]
    // zones : bouts de tablier (la couverture va jusqu'à W de l'axe entre sa - 6 et sa), angles extérieurs des coudes,
    // côtés sans parapet (autre chaussée, trottoir), bouts de fente entre jumeaux, bandes sous couronnement
    for (const d of decks) {
      for (const [s, sg] of [[d.sa, -1], [d.sb, 1]]) { net.pointAt(d.r, Math.max(0, Math.min(d.r._len, s + sg * 3)), 0, o); regions.push([o.x, o.z, d.W + 4, d]); }
      for (let k = 1; k + 1 < d.r.points.length; k++) { const c = d.r._cum[k]; if (c <= d.sa || c >= d.sb) continue; for (const sg of [1, -1]) { net.pointAt(d.r, c, sg * d.W, o); regions.push([o.x, o.z, 3, d]); } }
    }
    { const seen = new Set(); for (let i = 0; i < rimSeeds.length; i += 4) { const k = Math.round(rimSeeds[i] / 2) * 100003 + Math.round(rimSeeds[i + 1] / 2); if (seen.has(k)) continue; seen.add(k); regions.push([rimSeeds[i], rimSeeds[i + 1], rimSeeds[i + 2], rimSeeds[i + 3]]); } }
    { const seenW = new Set(); for (let i = 0; i < walkEnds.length; i += 2) { const k = Math.round(walkEnds[i] / 3) * 100003 + Math.round(walkEnds[i + 1] / 3); if (seenW.has(k)) continue; seenW.add(k); regions.push([walkEnds[i], walkEnds[i + 1], 3, null]); } }
    const D4 = [[1, 0], [-1, 0], [0, 1], [0, -1]], DG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
    const blocked = (x, z) => collision.resolveCircle(x, z, 0.3, yC).hit;
    const addEdge = (i, j, di, dj, d, force) => {
      const ek = cellK(i, j) * 4 + (di > 0 ? 0 : di < 0 ? 1 : dj > 0 ? 2 : 3); const cur = edges.get(ek); if (cur || (cur === null && !force)) return;
      const x = i * RS, z = j * RS, qx = x + di * RS, qz = z + dj * RS;
      // déjà arrêté (parapet de pont ou de quai, bord de berge) : on ne pose rien, sauf si un pas en diagonale passe à côté
      if (!force && (blocked(x, z) || blocked(qx, qz))) { edges.set(ek, null); return; }
      // jamais dans les voies d'une chaussée : compté (le remplissage ci-dessous les a déjà rendues praticables)
      if (net.roadAtPad((x + qx) / 2, (z + qz) / 2, 0.3, true, 0)) { edges.set(ek, null); if (rim.onRoad++ < 40) rim.onRoadAt.push(+((x + qx) / 2).toFixed(2), +((z + qz) / 2).toFixed(2)); return; }
      edges.set(ek, [i, j, di, dj, d]);
    };
    const filled = []; // cases rendues praticables : i, j, tablier
    // dalle visible (couronnement) sur une case praticable au-dessus de l'eau : le sol gagné sur l'eau se voit, le parapet
    // qui le borde n'y flotte pas
    const slabbed = new Set();
    const slab = (i, j) => {
      const k = cellK(i, j); if (slabbed.has(k)) return; slabbed.add(k);
      const x = i * RS, z = j * RS, e = RS / 2 + 0.03, yS = Y_GROUND + 0.002;
      surf.at(x, z).flatQuad([x - e, yS, z - e], [x + e, yS, z - e], [x + e, yS, z + e], [x - e, yS, z + e], L_PLAIN, 1, COPING);
    };
    for (const [cx, cz, R, d] of regions) {
      const i0 = Math.floor((cx - R) / RS), i1 = Math.ceil((cx + R) / RS), j0 = Math.floor((cz - R) / RS), j1 = Math.ceil((cz + R) / RS);
      // (le remplissage peut sortir de la zone, de 8 m au plus : ses cases sont bordées plus bas comme celles de la zone,
      // sinon le bord passerait au milieu des voies, Chemin de Halage)
      const inR = (i, j) => i >= i0 - 16 && i <= i1 + 16 && j >= j0 - 16 && j <= j1 + 16;
      // voies d'une chaussée qui débordent sur l'eau au bout d'un tablier (rue du quai au carrefour de tête de pont,
      // arrondi de fin de chaussée) : rendues praticables de proche en proche depuis la couverture, le bord est au-delà
      const queue = [];
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) if (st(i, j) === 1) queue.push(i, j);
      let nFill = 0;
      while (queue.length && nFill < 600) {
        const j = queue.pop(), i = queue.pop();
        for (const [di, dj] of D4) {
          const a = i + di, b = j + dj; if (!inR(a, b) || st(a, b) !== 2 || !net.roadAtPad(a * RS, b * RS, 0.6, true, 0)) continue;
          const x = a * RS, z = b * RS, kk = dkey(x, z); let w = wgrid.get(kk); if (!w) wgrid.set(kk, (w = [])); w.push(x, z, RS * 0.75);
          state.set(cellK(a, b), 1); queue.push(a, b); nFill++; rim.fill++; filled.push(a, b, d);
          slab(a, b);
        }
      }
    }
    // (toutes les régions remplies d'abord : un remplissage ne doit pas tomber derrière un bord déjà relevé)
    const scan = (i, j, d) => {
      if (st(i, j) !== 1) return;
      for (const [di, dj] of D4) if (st(i + di, j + dj) === 2) addEdge(i, j, di, dj, d, false);
      // pas en diagonale entre deux collisions qui se touchent presque (bout de parapet de pont / bout de parapet de
      // quai) : les deux arêtes de l'angle reçoivent un parapet
      for (const [di, dj] of DG) {
        if (st(i + di, j + dj) !== 2 || blocked(i * RS, j * RS) || blocked((i + di) * RS, (j + dj) * RS)) continue;
        if (st(i + di, j) === 2) addEdge(i, j, di, 0, d, true);
        if (st(i, j + dj) === 2) addEdge(i, j, 0, dj, d, true);
      }
    };
    for (const [cx, cz, R, d] of regions) {
      const i0 = Math.floor((cx - R) / RS), i1 = Math.ceil((cx + R) / RS), j0 = Math.floor((cz - R) / RS), j1 = Math.ceil((cz + R) / RS);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) scan(i, j, d);
    }
    for (let k = 0; k < filled.length; k += 3) scan(filled[k], filled[k + 1], filled[k + 2]);
    // les cases bordées par un parapet (et leurs voisines) qui ne sont que de l'eau à l'image (bande sous un couronnement
    // coupé, disque de bout de tablier hors du tablier) reçoivent la dalle : on voit le sol sur lequel on marche
    const bare = (i, j) => { const x = i * RS, z = j * RS; return st(i, j) === 1 && masks.isRiver(x, z) && bergeHeight(x, z) === undefined && !inDeckStrip(x, z) && !inGap(x, z); };
    for (const e of edges.values()) {
      if (!e || !bare(e[0], e[1])) continue;
      slab(e[0], e[1]);
      for (const [di, dj] of D4) if (bare(e[0] + di, e[1] + dj)) slab(e[0] + di, e[1] + dj);
    }
    // arêtes duales (bord entre la case praticable et la case à découvert), en demi-pas entiers, puis chaînage
    const segs = [], ends = new Map(), ckey = (X, Z) => (X + 80000) * 160000 + (Z + 80000);
    for (const e of edges.values()) {
      if (!e) continue;
      const [i, j, di, dj, d] = e, X = 2 * i + di, Z = 2 * j + dj; // milieu entre les deux cases
      const a = di ? [X, Z - 1] : [X - 1, Z], b = di ? [X, Z + 1] : [X + 1, Z];
      const id = segs.length; segs.push({ a, b, d, used: false, cov: [-di, -dj] }); // cov : vers la case praticable
      for (const p of [a, b]) { const k = ckey(p[0], p[1]); let l = ends.get(k); if (!l) ends.set(k, (l = [])); l.push(id); }
    }
    rim.edges = segs.length;
    const chains = [];
    const walk = (id0) => {
      const s0 = segs[id0]; s0.used = true; const pts = [s0.a, s0.b], meta = [s0];
      for (const fwd of [true, false]) {
        for (;;) {
          const tip = fwd ? pts[pts.length - 1] : pts[0], l = ends.get(ckey(tip[0], tip[1]));
          const nid = l && l.length === 2 ? l.find((q) => !segs[q].used) : undefined; if (nid === undefined) break;
          const sN = segs[nid]; sN.used = true; meta.push(sN);
          const nxt = sN.a[0] === tip[0] && sN.a[1] === tip[1] ? sN.b : sN.a;
          if (fwd) pts.push(nxt); else pts.unshift(nxt);
        }
      }
      chains.push({ pts: pts.map((p) => [p[0] * RS / 2, p[1] * RS / 2]), meta });
    };
    for (const [, l] of ends) if (l.length !== 2) for (const id of l) if (!segs[id].used) walk(id); // bouts de chaîne d'abord
    for (let id = 0; id < segs.length; id++) if (!segs[id].used) walk(id);
    // simplification (Douglas-Peucker, 0,3 m) : l'escalier de la grille devient une ligne
    const simplify = (P, tol) => {
      if (P.length < 3) return P;
      const keep = new Uint8Array(P.length); keep[0] = keep[P.length - 1] = 1; const stack = [[0, P.length - 1]];
      while (stack.length) {
        const [a, b] = stack.pop(); const ax = P[a][0], az = P[a][1], ex = P[b][0] - ax, ez = P[b][1] - az, l = Math.hypot(ex, ez) || 1e-9;
        let bi = -1, bd = tol;
        for (let k = a + 1; k < b; k++) { const dd = Math.abs((P[k][0] - ax) * ez - (P[k][1] - az) * ex) / l; if (dd > bd) { bd = dd; bi = k; } }
        if (bi > 0) { keep[bi] = 1; stack.push([a, bi], [bi, b]); }
      }
      return P.filter((_, k) => keep[k]);
    };
    // distance aux voies d'une chaussée voisine (la face du parapet, demi-épaisseur 0,32, n'y entre jamais)
    const laneGap = (x, z) => { let g = Infinity; for (const sg of net.segmentsNear(x, z, 2, 0)) { if (roads[sg[6]]._ped) continue; const dx = sg[2] - sg[0], dz = sg[3] - sg[1], l2 = dx * dx + dz * dz;
      const t = l2 ? Math.max(0, Math.min(1, ((x - sg[0]) * dx + (z - sg[1]) * dz) / l2)) : 0; g = Math.min(g, Math.hypot(x - sg[0] - dx * t, z - sg[1] - dz * t) - sg[4]); } return g; };
    // cote du sol praticable bordé, prise côté couverture : la surface la plus proche du niveau du sol (rampe d'un pont
    // autoroutier, ONIA : 1,2 à 1,7 m ; sous un tablier perché, Embouchure : le sol, pas le tablier à 6,5 m)
    const coverY = (x, z) => { const h = levels ? levels.layer(x, z, baseHeightAt(x, z), Y_GROUND + 0.3) : undefined; return h === undefined ? Y_GROUND : Math.max(Y_GROUND, h); };
    const built = []; // [ax, az, bx, bz, ya, yb, visible, BL, BR, metal, capA, capB, nx, nz (vers le sol praticable)]
    for (const ch of chains) {
      // simplification à 0,6 m : l'escalier de la grille de 0,5 m (écart ±0,25 m à la droite d'un bord en biais, marche
      // entière de 0,5 m d'un bord presque parallèle à la grille) devient une ligne : dessus continu, pas de redans
      const P = simplify(ch.pts, 0.6), d = ch.meta.find((m) => m.d)?.d || null;
      const BR = d ? d.BR : QUAY, BL = d ? d.BL : L_STONE, metal = !!(d && d.metal);
      const S = [];
      for (let k = 0; k + 1 < P.length; k++) {
        const [ax, az] = P[k], [bx, bz] = P[k + 1], L = Math.hypot(bx - ax, bz - az); if (L < 0.05) continue;
        const ux = (bx - ax) / L, uz = (bz - az) / L, mx = (ax + bx) / 2, mz = (az + bz) / 2;
        // côté praticable : le parapet y est décalé (il repose sur le sol, pas en porte-à-faux sur la berge)
        let nx = -uz, nz = ux;
        if (!walkCover(mx + nx * 0.4, mz + nz * 0.4) && walkCover(mx - nx * 0.4, mz - nz * 0.4)) { nx = -nx; nz = -nz; }
        let gap = Infinity; for (let q = 0; q <= 4; q++) gap = Math.min(gap, laneGap(ax + (bx - ax) * q / 4, az + (bz - az) * q / 4));
        S.push({ ax, az, bx, bz, ux, uz, nx, nz, L, gap });
      }
      if (!S.length) continue;
      // un seul décalage pour toute la chaîne (des décalages différents d'un tronçon à l'autre font des redans) :
      // 0,2 m vers le sol praticable, moins si une chaussée est proche (sa collision reste à 0,3 m des voies) ; -0,45 au plus vers le vide (la face côté
      // praticable reste à 0,13 m du bord : un piéton de 0,3 m ne passe pas)
      let sh = 0.2; for (const s of S) sh = Math.min(sh, s.gap - 0.64); sh = Math.max(-0.45, sh);
      for (let k = 0; k < S.length; k++) {
        const s = S[k];
        // bouts : 0,45 m de recouvrement contre le parapet voisin (0,2 près d'une chaussée, rien contre ses voies) ; angles intérieurs de la
        // chaîne : le demi-tronçon de 0,25 m qui ferme l'onglet
        const endX = (g) => (g < 0.7 ? 0 : g < 1.2 ? 0.2 : 0.45); // bout de chaîne : jusqu'à 0,45 m dans le parapet voisin (pas de fente à voir entre les deux)
        const ea = k > 0 ? 0.25 : endX(laneGap(s.ax, s.az)), eb = k < S.length - 1 ? 0.25 : endX(laneGap(s.bx, s.bz));
        const ax = s.ax + s.nx * sh - s.ux * ea, az = s.az + s.nz * sh - s.uz * ea, bx = s.bx + s.nx * sh + s.ux * eb, bz = s.bz + s.nz * sh + s.uz * eb;
        built.push([ax, az, bx, bz, coverY(ax + s.nx * 0.4, az + s.nz * 0.4), coverY(bx + s.nx * 0.4, bz + s.nz * 0.4), true, BL, BR, metal, k === 0, k === S.length - 1, s.nx, s.nz, '', chains.indexOf(ch), s.L]);
        rim.segs++; rim.len += s.L;
      }
    }
    // Le parapet est VISIBLE partout où il a une collision (jamais de mur invisible devant un bord ouvert : tête du Pont
    // de Sully, bout de tablier de Toulouse), sauf pour un tronçon qui double un parapet visible (axes à moins de 0,9 m
    // sur toute sa longueur) : collision seule.
    // un parapet visible (quai, tablier) passe-t-il à moins de r de (x, z), à la hauteur y ? (les boîtes de bord de
    // berge, invisibles, ne comptent pas)
    const nearParapet = (x, z, r, y) => {
      for (let i = 0; i < parapetLines.length; i += 5) {
        const ax = parapetLines[i], az = parapetLines[i + 1], ex = parapetLines[i + 2] - ax, ez = parapetLines[i + 3] - az;
        if (parapetLines[i + 4] < y || Math.abs(x - ax) > Math.abs(ex) + r + 1 || Math.abs(z - az) > Math.abs(ez) + r + 1) continue;
        const l2 = ex * ex + ez * ez || 1e-9; let t = ((x - ax) * ex + (z - az) * ez) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        if ((ax + ex * t - x) ** 2 + (az + ez * t - z) ** 2 < r * r) return true;
      }
      return false;
    };
    for (const b of built) {
      let all = true, low = 0;
      const ux = b[2] - b[0], uz = b[3] - b[1], nx = b[12], nz = b[13];
      for (let q = 0; q <= 4; q++) {
        const x = b[0] + ux * q / 4, z = b[1] + uz * q / 4;
        if (all && !nearParapet(x, z, 0.9, (q < 2 ? b[4] : b[5]) + 0.5)) all = false;
        const bh = bergeHeight(x - nx * 0.6, z - nz * 0.6); if (bh !== undefined && bh < (q < 2 ? b[4] : b[5]) - 1.5) low++;
      }
      b[14] = (all ? 'd' : '') + 'b' + low; // diagnostic : double un parapet, échantillons (sur 5) au-dessus d'une berge basse
      // visible partout : là où il arrête le joueur, le bord du sol praticable se voit (tête de pont, chaussée, place) et
      // une collision sans mur y ferait un mur invisible ; caché seulement s'il double un parapet visible
      if (all) b[6] = false;
      if (!b[6]) rim.hidden = (rim.hidden || 0) + 1;
    }
    for (const [ax, az, bx, bz, ya, yb, vis, BL, BR, metal, capA, capB, , , why] of built) {
      if (vis) {
        const bld = surf.at((ax + bx) / 2, (az + bz) / 2);
        if (metal) { bld.prism(ax, az, bx, bz, 0.1, ya + 1.0, yb + 1.0, 0.1, L_PLAIN, BR, false); bld.prism(ax, az, bx, bz, 0.06, ya, yb, 0.55, L_PLAIN, BR, false); bld.prism(ax, az, bx, bz, 0.22, ya, yb, 0.18, L_PLAIN, BR, false); }
        else bld.prism(ax, az, bx, bz, 0.5, ya, yb, PARAPET_H + 0.1, BL, BR, capA || capB);
        // bandeau sous le parapet (épaisseur de la dalle vue d'en bas, comme la corniche d'un tablier) : pas de mur en
        // lame de couteau au-dessus de la berge ou de l'eau
        bld.prism(ax, az, bx, bz, metal ? 0.3 : 0.5, ya - 0.45, yb - 0.45, 0.45, L_PLAIN, COPING, capA || capB);
      }
      // du niveau du sol (couverture au sol sous la rampe d'un tablier perché, ONIA) au-dessus du parapet
      addParapetBox(ax, az, bx, bz, Y_GROUND - 0.6, Math.max(ya, yb) + PARAPET_H + 0.6);
      rim.at.push([+ax.toFixed(2), +az.toFixed(2), +bx.toFixed(2), +bz.toFixed(2), +ya.toFixed(2), vis ? 1 : 0, why]);
    }
    rim.len = Math.round(rim.len * 10) / 10; rim.cells = state.size;
  }
  rim.ms = Math.round(performance.now() - tRim0);

  // dalle entre deux tabliers jumeaux (au niveau des trottoirs, visible des deux côtés)
  for (const [d, sg, sA, sB, tA, tB] of gapSlabs) {
    const r = d.r, inA = r._hw + r._sw - 0.1;
    net.pointAt(r, sA, sg * inA, o); const a0 = [o.x, o.z]; net.pointAt(r, sB, sg * inA, o); const b0 = [o.x, o.z];
    const wA = decks[tA.id].r, wB = decks[tB.id].r;
    // chaussées jointives ou qui se chevauchent (route doublée par une voie voisine) : pas de fente à combler, pas de
    // dalle posée sur les voies
    if (tA.proj - (wA._hw + wA._sw - 0.1) < inA + 0.3 || tB.proj - (wB._hw + wB._sw - 0.1) < inA + 0.3) continue;
    net.pointAt(r, sA, sg * Math.max(inA + 0.2, tA.proj - (wA._hw + wA._sw - 0.1)), o); const a1 = [o.x, o.z];
    net.pointAt(r, sB, sg * Math.max(inA + 0.2, tB.proj - (wB._hw + wB._sw - 0.1)), o); const b1 = [o.x, o.z];
    const bld = surf.at(a0[0], a0[1]), y = Y_WALK - 0.004, p = [[a0[0], y, a0[1]], [b0[0], y, b0[1]], [b1[0], y, b1[1]], [a1[0], y, a1[1]]];
    bld.flatQuad(p[0], p[1], p[2], p[3], L_SIDEWALK, 2, COPING);
    const n0 = bld.idx.length; bld.flatQuad(p[0], p[1], p[2], p[3], L_PLAIN, 0, [150, 144, 132]); // sous-face (vue depuis l'eau)
    for (let q = n0; q < bld.idx.length; q += 3) { const t = bld.idx[q + 1]; bld.idx[q + 1] = bld.idx[q + 2]; bld.idx[q + 2] = t; }
    for (let q = bld.n - 4; q < bld.n; q++) { bld.pos[q * 3 + 1] = y - 0.5; bld.nrm[q * 4 + 1] = -127; }
  }

  // éléments propres aux ponts célèbres
  const box = (x, z, dx, dz, len, w, y0, h, layer, col) => surf.at(x, z).prism(x - dx * len / 2, z - dz * len / 2, x + dx * len / 2, z + dz * len / 2, w, y0, y0, h, layer, col, true);
  for (const d of decks) {
    const { r, sa, sb, W } = d, L = sb - sa;
    if (d.kind === 'alex') {
      // quatre pylônes de pierre surmontés de groupes dorés, candélabres le long du parapet
      for (const s of [sa + 1.5, sb - 1.5]) for (const sg of [1, -1]) {
        net.pointAt(r, s, sg * (W + 1.6), o);
        if (masks.isRiver(o.x, o.z)) continue; // seulement aux culées (le pont peut être découpé en plusieurs tronçons)
        box(o.x, o.z, o.dx, o.dz, 3.2, 3.2, 0, 15, L_STONE, [236, 228, 210]);
        box(o.x, o.z, o.dx, o.dz, 3.8, 3.8, 15, 0.7, L_PLAIN, [236, 228, 210]);
        box(o.x, o.z, o.dx, o.dz, 2.2, 1.2, 15.7, 2.6, L_PLAIN, [235, 180, 45]);
        box(o.x, o.z, o.dx, o.dz, 0.9, 2.4, 17.2, 1.6, L_PLAIN, [235, 180, 45]);
        collision.addBox({ x: o.x, z: o.z, hw: 1.7, hd: 1.7, rot: Math.atan2(-o.dz, o.dx), top: 19, tag: 'parapet' }); // sommet du pylône (bas à 0, 18,8 m) : on plane au-dessus
      }
      for (let s = sa + 10; s < sb - 8; s += 9) for (const sg of [1, -1]) { net.pointAt(r, s, sg * (W - 0.3), o); box(o.x, o.z, o.dx, o.dz, 0.16, 0.16, 1.1, 3.0, L_PLAIN, [40, 46, 44]); box(o.x, o.z, o.dx, o.dz, 0.5, 0.5, 4.1, 0.5, L_PLAIN, [240, 225, 180]); }
    } else if (d.kind === 'neuf') {
      // demi-lunes au droit de chaque pile
      const n = Math.max(1, Math.round(L / 19));
      for (let i = 1; i < n; i++) for (const sg of [1, -1]) {
        if (d.innerAt(sg, sa + (L * i) / n)) continue; // pas entre deux tabliers jumeaux
        net.pointAt(r, sa + (L * i) / n, sg * (W + 0.75), o);
        box(o.x, o.z, o.dx, o.dz, 3.4, 1.9, -6.5, 6.5 + Y_GROUND, L_STONE, NEUF);
        box(o.x, o.z, o.dx, o.dz, 3.4, 1.9, Y_GROUND, 0.14, L_PLAIN, COPING);
        net.pointAt(r, sa + (L * i) / n, sg * (W + 1.5), o); box(o.x, o.z, o.dx, o.dz, 3.4, 0.4, Y_GROUND, 1.1, L_STONE, NEUF);
      }
    } else if (d.kind === 'bir') {
      // viaduc du métro : deux files de colonnettes de fonte et tablier supérieur (sans collision : décor)
      // tablier jumeau (deux chaussées) : un seul viaduc, posé par le tablier d'indice le plus bas, dans l'axe de l'ouvrage
      let tw = null, tsg = 0;
      for (const sg of [1, -1]) for (const t of d.inner[sg]) if (t && decks[t.id].kind === 'bir' && (!tw || t.proj < tw.proj)) { tw = t; tsg = sg; }
      if (tw && tw.id < d.id) continue;
      const c0 = tw ? tsg * tw.proj / 2 : 0;
      for (let s = sa; s <= sb; s += 6) for (const sg of [1, -1]) { net.pointAt(r, s, c0 + sg * 2.4, o); box(o.x, o.z, o.dx, o.dz, 0.34, 0.34, 0.1, 6.3, L_PLAIN, [96, 112, 104]); }
      for (let s = sa; s < sb; s += 12) { net.pointAt(r, Math.min(sb, s + 6), c0, o); box(o.x, o.z, o.dx, o.dz, 12.1, 7.4, 6.4, 1.1, L_PLAIN, [110, 126, 118]); }
    }
  }

  // ---------- 3 bis. bouquinistes sur les parapets, péniches amarrées
  const BQ_L = profile.bookstalls?.left || [1, 0], BQ_R = profile.bookstalls?.right || [1, 0]; // plages (x) des boîtes de bouquinistes par rive
  let acc = 200, nBoat = 0, nBox = 0;
  for (const poly of masks.riverPolys) {
    if (ponds.has(poly)) continue;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if (outside(a) && outside(b)) continue;
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 2) continue;
      const dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L;
      for (let t = 1.5; t < L - 1.5; t += 2.6) {
        const x = a[0] + dx * t, z = a[1] + dz * t;
        let nx = -dz, nz = dx;
        const wP = masks.isRiver(x + nx * probe, z + nz * probe), wM = masks.isRiver(x - nx * probe, z - nz * probe);
        if (wP === wM) continue;
        if (wP) { nx = -nx; nz = -nz; }
        // boîtes vertes des bouquinistes (par groupes de 4, un vide entre les groupes)
        const left = nz > 0.25 && x > BQ_L[0] && x < BQ_L[1], right = nz < -0.25 && x > BQ_R[0] && x < BQ_R[1];
        if ((left || right) && (Math.floor(t / 2.6) % 6) < 4 && !nearDeck(x, z, 3) && !net.roadAtPad(x + nx * 0.3, z + nz * 0.3, 0.6, false) && bergeHeight(x - nx * 2.8, z - nz * 2.8) !== 0) {
          box(x + nx * 0.3, z + nz * 0.3, dx, dz, 2.0, 0.78, Y_QUAY + PARAPET_H, 0.6, L_PLAIN, [26, 62, 42]);
          box(x + nx * 0.3, z + nz * 0.3, dx, dz, 2.1, 0.86, Y_QUAY + PARAPET_H + 0.6, 0.06, L_PLAIN, [20, 48, 33]); nBox++;
        }
        // péniches amarrées le long des quais
        acc += 2.6;
        const bo = bergeHeight(x - nx * 3, z - nz * 3) !== undefined ? BW + 0.6 : 0; // amarrée contre la berge s'il y en a une
        if (profile.boats !== false && acc > (bo ? 150 : 430) && !nearDeck(x, z, 30) && masks.isRiver(x - nx * (5 + bo), z - nz * (5 + bo)) && masks.isRiver(x - nx * 9, z - nz * 9) && masks.isRiver(x - nx * 5 + dx * 16, z - nz * 5 + dz * 16) && masks.isRiver(x - nx * 5 - dx * 16, z - nz * 5 - dz * 16)) {
          acc = 0; nBoat++;
          const bx = x - nx * (4.6 + bo), bz = z - nz * (4.6 + bo), long = nBoat % 3 === 0;
          if (bo) box(x - nx * (BW + 1.2), z - nz * (BW + 1.2), nx, nz, 3.4, 1.1, Y_B - 0.05, 0.12, L_PLAIN, [150, 120, 84]); // passerelle
          const hull = nBoat % 2 ? [36, 40, 48] : [92, 34, 30], len = long ? 44 : 30;
          box(bx, bz, dx, dz, len, 5.2, WATER_LEVEL - 0.4, 1.7, L_PLAIN, hull);
          box(bx, bz, dx, dz, len - 1.2, 4.6, WATER_LEVEL + 1.3, 0.08, L_PLAIN, [120, 96, 70]);
          if (long) { box(bx, bz, dx, dz, len * 0.7, 4.2, WATER_LEVEL + 1.3, 1.9, L_PLAIN, [225, 228, 230]); box(bx, bz, dx, dz, len * 0.7 + 0.6, 4.5, WATER_LEVEL + 3.2, 0.12, L_PLAIN, [245, 245, 240]); } // bateau-mouche vitré
          else box(bx - dx * len * 0.3, bz - dz * len * 0.3, dx, dz, len * 0.28, 3.8, WATER_LEVEL + 1.3, 1.7, L_PLAIN, [228, 224, 214]);
        }
      }
    }
  }

  // ---------- 3 ter. lacs et mares : berge de terre du plan d'eau (WATER_LEVEL, contrat isRiver) jusqu'au sol local
  // (baseHeightAt), clôture de bois à lisses (visible, avec sa collision) en retrait du bord, ouverte là où une chaussée
  // ou un ponton franchit la berge
  const BANK = [104, 96, 70], WOOD = [118, 90, 60];
  /** Les voies d'une chaussée qui LONGE la berge passent-elles à moins de hw + 0,55 de (x, z) ? (une impasse qui bute sur l'eau : non, la clôture la ferme) */
  const roadAlong = (x, z, dx, dz) => net.segmentsNear(x, z, 0.55, 0).some((sg) => { if (roads[sg[6]]._ped) return false; const ex = sg[2] - sg[0], ez = sg[3] - sg[1], l = Math.hypot(ex, ez) || 1; return Math.abs((ex * dx + ez * dz) / l) >= 0.5; });
  for (const poly of ponds) {
    let fA = null, fB = null, fy0 = Infinity, fy1 = -Infinity; // tronçon de clôture en cours (collision fusionnée)
    const fFlush = () => { if (fA) { const len = Math.hypot(fB[0] - fA[0], fB[1] - fA[1]); if (len > 0.3) collision.addBox({ x: (fA[0] + fB[0]) / 2, z: (fA[1] + fB[1]) / 2, hw: len / 2 + 0.1, hd: 0.2, rot: Math.atan2(-(fB[1] - fA[1]), fB[0] - fA[0]), bottom: fy0 - 1, top: fy1 + 1.6, tag: 'parapet' }); } fA = null; fy0 = Infinity; fy1 = -Infinity; };
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.2) continue;
      const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L; let nx = -dz, nz = dx; // normale vers l'eau
      if (!pointInPoly(mx + nx * 0.3, mz + nz * 0.3, poly)) { nx = -nx; nz = -nz; }
      const ha = baseHeightAt(a[0], a[1]) + Y_GROUND, hb = baseHeightAt(b[0], b[1]) + Y_GROUND;
      const bld = surf.at(mx, mz);
      bld.wall(a[0], a[1], b[0], b[1], WATER_LEVEL - 0.6, ha, WATER_LEVEL - 0.6, hb, nx, nz, L_PLAIN, BANK, 0);
      // clôture à 0,4 m du bord, côté terre : échantillons de 0,5 m, coupée au droit d'un tablier (jusqu'à la ligne de
      // son parapet), d'une voie qui franchit la berge et des voies d'une chaussée (hw + 0,55 : jamais sur la chaussée)
      const m = Math.max(1, Math.ceil(L / 0.5)), cov = new Uint8Array(m);
      for (let i = 0; i < m; i++) {
        const t = (i + 0.5) / m, x = a[0] + (b[0] - a[0]) * t - nx * 0.4, z = a[1] + (b[1] - a[1]) * t - nz * 0.4;
        cov[i] = inDeckStrip(x, z) || roadCrossesEdge(x, z, dx, dz) || roadAlong(x, z, dx, dz) ? 1 : 0;
      }
      for (let i0 = 0; i0 < m;) {
        let i1 = i0 + 1; while (i1 < m && cov[i1] === cov[i0]) i1++;
        const open = cov[i0] === 1, t0 = i0 / m, t1 = i1 / m; i0 = i1;
        if (open) continue;
        const ax = a[0] + (b[0] - a[0]) * t0 - nx * 0.4, az = a[1] + (b[1] - a[1]) * t0 - nz * 0.4, bx = a[0] + (b[0] - a[0]) * t1 - nx * 0.4, bz = a[1] + (b[1] - a[1]) * t1 - nz * 0.4;
        const y0 = ha + (hb - ha) * t0, y1 = ha + (hb - ha) * t1, len = L * (t1 - t0);
        bld.prism(ax, az, bx, bz, 0.07, y0 + 0.85, y1 + 0.85, 0.1, L_PLAIN, WOOD, false);
        bld.prism(ax, az, bx, bz, 0.06, y0 + 0.42, y1 + 0.42, 0.08, L_PLAIN, WOOD, false);
        const np = Math.max(1, Math.round(len / 2.5));
        for (let q = 0; q <= np; q++) { const f = q / np; box2(ax + (bx - ax) * f, az + (bz - az) * f, dx, dz, 0.12, 0.12, y0 + (y1 - y0) * f, 0.98, L_PLAIN, WOOD); }
        fA = [ax, az]; fB = [bx, bz]; fy0 = Math.min(y0, y1); fy1 = Math.max(y0, y1); fFlush();
      }
    }
  }

  // ---------- 4. eau
  const wn = createWaterNormal(THREE);
  const uni = { uWTime: { value: 0 }, uWNrm: { value: wn }, uWSky: { value: new THREE.Color(0x9fb8cc) } };
  const mat = new THREE.MeshStandardMaterial({ color: 0x2c3a31, roughness: 0.2, metalness: 0.0 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uni);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uWTime; uniform sampler2D uWNrm; uniform vec3 uWSky; varying vec3 vWPos;`)
      .replace('#include <normal_fragment_maps>', `
{
  vec2 p = vWPos.xz;
  // quatre nappes de vaguelettes à des échelles et orientations différentes (pas de trame visible)
  vec2 pa = mat2(0.80, 0.60, -0.60, 0.80) * p, pb = mat2(0.28, 0.96, -0.96, 0.28) * p, pc = mat2(-0.62, 0.78, -0.78, -0.62) * p;
  vec2 n1 = texture2D(uWNrm, p * 0.0113 + vec2(uWTime * 0.004, uWTime * 0.002)).xy * 2.0 - 1.0;
  vec2 n2 = texture2D(uWNrm, pa * 0.043 + vec2(-uWTime * 0.011, uWTime * 0.007)).xy * 2.0 - 1.0;
  vec2 n3 = texture2D(uWNrm, pb * 0.137 + vec2(uWTime * 0.03, -uWTime * 0.021)).xy * 2.0 - 1.0;
  vec2 n4 = texture2D(uWNrm, pc * 0.41 + vec2(uWTime * 0.06, uWTime * 0.05)).xy * 2.0 - 1.0;
  n2 = mat2(0.80, -0.60, 0.60, 0.80) * n2; n3 = mat2(0.28, -0.96, 0.96, 0.28) * n3; n4 = mat2(-0.62, -0.78, 0.78, -0.62) * n4;
  float dist = length(vViewPosition);
  float fade = 1.0 / (1.0 + dist * 0.01), fade2 = 1.0 / (1.0 + dist * 0.04);
  vec3 wn = normalize(vec3(n1 * 0.35 + n2 * 0.5 + n3 * 0.55 * fade + n4 * 0.45 * fade2, 2.0));
  // plan horizontal : tangente = X monde, bitangente = Z monde
  vec3 wN = normalize(vec3(wn.x, wn.z, wn.y));
  normal = normalize((viewMatrix * vec4(wN, 0.0)).xyz);
}`)
      .replace('#include <opaque_fragment>', `
{
  float ndv = saturate(dot(normal, normalize(vViewPosition)));
  float fres = 0.03 + 0.97 * pow(1.0 - ndv, 5.0);
  outgoingLight = mix(outgoingLight, uWSky, clamp(fres, 0.0, 1.0) * 0.85);
}
#include <opaque_fragment>`);
  };
  mat.color.setHex(profile.waterColor ?? 0x2c3a31);
  // surface de l'eau : les polygones du fleuve (et leurs prolongements hors emprise), triangulés
  const wp = [], wi = [];
  for (const poly of masks.waterPolys) {
    if (poly._ribbon) continue; // canaux et ruisseaux : surface propre, à leur niveau (waterways.js)
    const contour = poly.map((p) => new THREE.Vector2(p[0], p[1]));
    let tris = [];
    try { tris = THREE.ShapeUtils.triangulateShape(contour, []); } catch { tris = []; }
    const base = wp.length / 3;
    for (const p of poly) wp.push(p[0], WATER_LEVEL, p[1]);
    for (const t of tris) wi.push(base + t[0], base + t[1], base + t[2], base + t[0], base + t[2], base + t[1]); // deux faces : sens des polygones indifférent
  }
  const wg = new THREE.BufferGeometry();
  wg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(wp.length ? wp : [0, 0, 0]), 3));
  { const nn = new Float32Array(Math.max(3, wp.length)); for (let i = 1; i < nn.length; i += 3) nn[i] = 1; wg.setAttribute('normal', new THREE.BufferAttribute(nn, 3)); }
  wg.setIndex(wi);
  const water = new THREE.Mesh(wg, mat);
  water.receiveShadow = true; water.name = 'fleuve'; water.frustumCulled = false; water.matrixAutoUpdate = false; water.visible = wi.length > 0;
  scene.add(water);
  levels?.setBerge(bergeHeight, (x, z) => nearDeck(x, z, 0) || inWalk(x, z));

  const tmpC = new THREE.Color();
  const covers = [], coverInfo = [];
  const extraCover = (x, z) => { for (let i = 0; i < covers.length; i++) if (covers[i](x, z)) return true; return false; };
  return {
    water, waterMaterial: mat, waterUniforms: uni, decks,
    // pad <= 0 : « sol praticable au-dessus de l'eau » (isWater, accessoires), bande sous couronnement comprise
    // + tabliers enregistrés par d'autres ouvrages (petits ponts des canaux : waterways.js, addCover)
    nearDeck: (x, z, pad) => nearDeck(x, z, pad) || (!(pad > 0) && (inWalk(x, z) || extraCover(x, z))),
    /** Enregistre un sol praticable au-dessus de l'eau d'un autre ouvrage : fn(x, z) -> booléen (compté par nearDeck(x, z, 0)). */
    addCover: (fn, info) => { covers.push(fn); if (info) coverInfo.push(...info); },
    /** Diagnostic (sondes) : emprises [cx, cz, R] des sols enregistrés par addCover. */
    coverInfo,
    boats: nBoat, bookstalls: nBox, bergeHeight, bergeLamps, bergeLen: Math.round(bergeLen), ramps: nRamps, stairs: nStairs, runsInfo, Y_B, ponds: ponds.size, gapSlabs: gapSlabs.length, inDeckStrip, rim, walkCover,
    /** Diagnostic (sondes) : quads de berge / rampe à moins de r de (x, z) -> [[ax, az, bx, bz, cx, cz, dx, dz, h0, h1], ...]. */
    _bergeQuadsNear: (x, z, r = 0) => { const out = []; for (let q = 0; q < nQ; q++) { let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity; for (let k = 0; k < 8; k += 2) { x0 = Math.min(x0, HQ[q * 10 + k]); x1 = Math.max(x1, HQ[q * 10 + k]); z0 = Math.min(z0, HQ[q * 10 + k + 1]); z1 = Math.max(z1, HQ[q * 10 + k + 1]); } if (x >= x0 - r && x <= x1 + r && z >= z0 - r && z <= z1 + r) out.push(Array.from(HQ.subarray(q * 10, q * 10 + 10), (v) => +v.toFixed(2))); } return out; },
    _coverWhy: (x, z, dx, dz, nx = 0, nz = 0) => [inDeckStrip(x, z), inGap(x, z), roadCrossesEdge(x, z, dx, dz), laneShift(x, z, nx, nz)], // diagnostic (sondes)
    update(dt, night) {
      uni.uWTime.value += dt;
      // reflet du ciel : couleur du brouillard / fond de scène (fournis par l'agent environnement)
      const src = scene.fog?.color || (scene.background?.isColor ? scene.background : null);
      if (src) tmpC.copy(src); else tmpC.setRGB(0.55, 0.68, 0.8).multiplyScalar(1 - night * 0.95);
      uni.uWSky.value.lerp(tmpC, 0.1);
    },
  };
}
