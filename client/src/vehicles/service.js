// Véhicules de service (police, pompiers) : modèles du trafic, hors catalogue du joueur (voir SERVICE_VEHICLES).
// - police_patrouille / police_break : carrosseries « loftées » de body.js (dérivées du taxi et du SUV) + livrée ;
// - fourgons et camions : générateur de caisses à part (buildBox) : coques extrudées à arêtes arrondies (profil latéral
//   avec passages de roue), panneaux plaqués (vitres, bandes, textes, rideaux), roues jumelées, essieux multiples.
// Rampe lumineuse de série dans la géométrie des optiques (canaux BEACON_L / BEACON_R) : elle clignote par flashBeacon,
// comme le gyrophare des voitures banalisées, sans matériau ni draw call en plus.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { GeoBuilder, mat } from './geo.js';
import { DEFS } from './defs.js';
import { CH, textUV } from './materials.js';
import { addWheel } from './wheels.js';
import { DECK_Y } from './aerial.js';

// ---------------------------------------------------------------------------------------------
// Couleurs
const BLUE = 0x1d3f9e, RED = 0xc8102e, WHITE = 0xf2f3f5, NAVY_BAND = 0x1d3f9e;
const LED = 0xe6efff, TAILC = 0x9a0c10, AMBER = 0xd9730a, REVC = 0xd8dde2, BEACON_C = 0x1446ff;
const DARK = { color: 0x0b0c0e, rough: 0.8, metal: 0 };
const PLASTIC = { color: 0x1c1e22, rough: 0.6, metal: 0 };
const WIN = { color: 0x0b0d11, rough: 0.12, metal: 0.4 };           // vitre (fond sombre brillant)
const GLASS_T = { color: 0x080b0e, rough: 0.35, metal: 0 };         // vitrage transparent : rough = opacité
const ALU = { color: 0xc4c8cd, rough: 0.35, metal: 0.85 };
const CHROME = { color: 0xd0d3d6, rough: 0.12, metal: 1 };
const TEXT = { color: 0xffffff, rough: 0.4, metal: 0 };
const STEEL_D = { color: 0x3a3e44, rough: 0.5, metal: 0.6 };

// ---------------------------------------------------------------------------------------------
// Rampe lumineuse : socle sombre, deux blocs bleus (gauche = BEACON_L, droite = BEACON_R), module central clair.
/** Ajoute une rampe de largeur w (m) posée en y (dessous du socle), centrée en z, dans le GeoBuilder des optiques. */
export function addLightBar(L, w, y, z, d = 0.28, x = 0) {
  const off = { color: 0x16181c, ch: CH.OFF };
  L.add(new THREE.BoxGeometry(w, 0.04, d), mat(x, y + 0.02, z), off);
  const mid = Math.min(0.22, w * 0.18), half = (w - mid) / 2 - 0.02;
  for (const s of [-1, 1]) {
    const ch = s < 0 ? CH.BEACON_L : CH.BEACON_R;
    // deux modules par côté, séparés par un fin joint sombre (dôme légèrement plus étroit en haut)
    const mw = (half - 0.02) / 2;
    for (let k = 0; k < 2; k++) {
      const cx = x + s * (mid / 2 + 0.01 + mw / 2 + k * (mw + 0.02));
      const g = new RoundedBoxGeometry(mw, 0.1, d - 0.03, 1, 0.025);
      L.add(g, mat(cx, y + 0.04 + 0.05, z), { color: BEACON_C, ch });
      g.dispose();
    }
    L.add(new THREE.BoxGeometry(0.02, 0.09, d - 0.05), mat(x + s * (mid / 2 + 0.01 + mw + 0.01), y + 0.085, z), off);
  }
  L.add(new THREE.BoxGeometry(mid, 0.085, d - 0.05), mat(x, y + 0.082, z), { color: 0xd4d8de, ch: CH.OFF });
}

// ---------------------------------------------------------------------------------------------
// Voitures (carrosserie de body.js) : rampe sur pieds posée sur le pavillon + feux bleus de calandre.
function carBar(barW, flashers) {
  return ({ P, decals, lights }) => {
    const cab = P.def.cabin, zW = P.zOf(cab.wsTop);
    const z = Math.min(zW + 0.42, P.zOf((cab.wsTop + (cab.rearTop ?? cab.wsTop + 0.3)) / 2));
    const t = P.tOf(z);
    let yc = -Infinity;
    for (const dz of [-0.13, 0, 0.13]) yc = Math.max(yc, P.yTopAt(P.tOf(z + dz), 0) ?? P.top(t));
    const y = yc + 0.035;
    addLightBar(lights, barW, y, z, 0.27);
    // pieds : du dessous du socle jusqu'au pavillon (bombé), près des extrémités
    for (const s of [-1, 1]) {
      const fx = s * (barW / 2 - 0.12), yr = P.yTopAt(t, Math.abs(fx)) ?? yc;
      decals.add(new THREE.BoxGeometry(0.06, y - yr + 0.03, 0.2), mat(fx, (y + yr) / 2 - 0.005, z), PLASTIC);
    }
    P.lightBar = { z, y, w: barW };
    for (const f of flashers) lights.add(new THREE.BoxGeometry(f.w, f.h, 0.02), mat(f.x, f.y, (P.buf.front(Math.abs(f.x), f.y) ?? P.zOf(0)) - 0.012), { color: BEACON_C, ch: f.x < 0 ? CH.BEACON_L : CH.BEACON_R });
  };
}
/** Bandes et texte latéraux d'une voiture (projection 'side', coordonnées z,y en m). */
const sideBand = (z0, z1, y0, y1, c, lift = 0.006) => ({ p: 'side', quad: [[z0, y0], [z1, y0], [z1, y1], [z0, y1]], sub: [40, 4], c, r: 0.35, mt: 0.05, lift });
const sideText = (name, z0, z1, y0, y1) => ({ p: 'side', quad: [[z1, y0], [z0, y0], [z0, y1], [z1, y1]], sub: [12, 3], c: 0xffffff, r: 0.4, text: name, lift: 0.011 });
const faceText = (proj, name, cx, cy, w, h) => {
  const s = proj === 'front' ? -1 : 1; // lu à l'endroit : de -x à +x vu de l'arrière, l'inverse vu de face
  return { p: proj, center: true, quad: [[cx - s * w / 2, cy - h / 2], [cx + s * w / 2, cy - h / 2], [cx + s * w / 2, cy + h / 2], [cx - s * w / 2, cy + h / 2]], sub: [6, 1], c: 0xffffff, r: 0.4, text: name, lift: 0.012 };
};

const T = DEFS.taxi, C = DEFS.porsche_cayenne;
const CAR_DEFS = {
  // Berline compacte (gabarit du taxi raccourci) : blanc, bande bleue liserée de rouge, « POLICE » sur les portes AV.
  police_patrouille: {
    ...T, fo: 0.86, wb: 2.68, wheelR: 0.32, tireW: 0.21,
    taxiSign: null, paint: 'solid', beltTrim: 'black', handleColor: 0x0c0c0d, handleMetal: 0.2,
    wheel: { style: 'cap', rimRatio: 0.66 }, plateIdx: 2, lightBar: true, exhausts: [],
    decals: (P) => [
      ...T.decals(P),
      // (au-dessus des passages de roue : la projection latérale ne doit pas tomber dans les arches)
      sideBand(P.zOf(0.035), P.zOf(0.975), 0.705, 0.825, BLUE),
      sideBand(P.zOf(0.035), P.zOf(0.975), 0.665, 0.688, RED, 0.007),
      sideText('police', P.zOf(0.255), P.zOf(0.47), 0.712, 0.818),
      faceText('rear', 'policeW', 0, 0.62, 0.5, 0.07),
    ],
    extras: carBar(1.12, [{ x: -0.3, y: 0.47, w: 0.09, h: 0.035 }, { x: 0.3, y: 0.47, w: 0.09, h: 0.035 }]),
  },
  // Break / SUV (gabarit du grand SUV, raccourci, sans aileron ni sorties) : bleu nuit, bande blanche « POLICE ».
  police_break: {
    ...C, fo: 0.9, wb: 2.8, wheelR: 0.36, tireW: 0.24,
    wing: null, exhausts: [], caliper: undefined, paint: 'metal', beltTrim: 'black',
    wheel: { style: 'five', rimRatio: 0.66, rimColor: 0x3a3d42, rimRough: 0.4, dish: 0.03 },
    plateIdx: 1, lightBar: true,
    decals: (P) => [
      ...C.decals(P),
      sideBand(P.zOf(0.035), P.zOf(0.975), 0.865, 0.985, WHITE, 0.008),
      sideBand(P.zOf(0.035), P.zOf(0.975), 0.828, 0.848, 0x3b7bd4, 0.007),
      sideText('policeW', P.zOf(0.27), P.zOf(0.48), 0.872, 0.978),
      faceText('rear', 'policeW', 0, 0.74, 0.56, 0.08),
    ],
    extras: carBar(1.2, [{ x: -0.36, y: 0.66, w: 0.1, h: 0.035 }, { x: 0.36, y: 0.66, w: 0.1, h: 0.035 }]),
  },
};

// ---------------------------------------------------------------------------------------------
// Générateur de caisses (fourgons, camions)

/**
 * Profil latéral (plan z,y) → THREE.Shape. Points : [z, y, rayon d'arrondi?] ; { arch: [zc, R, Ra] } = passage de roue
 * (arc de rayon Ra autour du centre de roue (zc, R)) entre deux points du bas de caisse. Parcours : bas de caisse de
 * l'avant vers l'arrière, puis arrière, pavillon, face avant.
 */
function profileShape(pts) {
  const s = new THREE.Shape();
  const n = pts.length;
  const pos = (e) => (e.arch ? null : e);
  let first = true, yb = pts[0][1];
  const to = (x, y) => { if (first) { s.moveTo(x, y); first = false; } else s.lineTo(x, y); };
  for (let i = 0; i < n; i++) {
    const e = pts[i];
    if (!e.arch) yb = e[1];
    if (e.arch) {
      const [zc, R, Ra] = e.arch;
      const dz = Math.sqrt(Math.max(0, Ra * Ra - (yb - R) * (yb - R))), a0 = Math.atan2(yb - R, dz);
      to(zc - dz, yb);
      s.absarc(zc, R, Ra, Math.PI - a0, a0, true);
      continue;
    }
    const [x, y, r = 0] = e, p0 = pos(pts[(i - 1 + n) % n]), p1 = pos(pts[(i + 1) % n]);
    if (!r || !p0 || !p1) { to(x, y); continue; }
    const d0 = Math.hypot(p0[0] - x, p0[1] - y), d1 = Math.hypot(p1[0] - x, p1[1] - y);
    const k0 = Math.min(r, d0 / 2) / d0, k1 = Math.min(r, d1 / 2) / d1;
    to(x + (p0[0] - x) * k0, y + (p0[1] - y) * k0);
    s.quadraticCurveTo(x, y, x + (p1[0] - x) * k1, y + (p1[1] - y) * k1);
  }
  s.closePath();
  return s;
}
/** Coque extrudée sur la largeur w (centrée en x), arêtes latérales arrondies (biseau), normales lissées sauf arêtes vives. */
function shellGeo(pts, w, lod, bevel = 0.05) {
  const g0 = new THREE.ExtrudeGeometry(profileShape(pts), {
    depth: w - 2 * bevel, steps: 1, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.6, bevelOffset: -bevel * 0.6,   // parois sur le profil exact
    bevelSegments: lod ? 1 : 3, curveSegments: lod ? 3 : 8,
  });
  g0.rotateY(-Math.PI / 2); g0.translate((w - 2 * bevel) / 2, 0, 0);
  const g = toCreasedNormals(g0, (38 * Math.PI) / 180);
  g0.dispose();
  return g;
}

function makeKit(spec, def, lod) {
  const L = spec.length, W = spec.width, zF = -L / 2, zR = L / 2;
  const paint = new GeoBuilder(), misc = new GeoBuilder(), glass = new GeoBuilder(), lights = new GeoBuilder();
  const K = { L, W, zF, zR, lod, paint, misc, glass, lights, wheelList: [], axles: [], anchors: {} };
  const tgt = (t) => (t === 'paint' ? paint : t === 'glass' ? glass : t === 'lights' ? lights : misc);
  const styleOf = (t, st) => (t === 'paint' ? { uv: 'keep' } : st);
  /** Coque extrudée : peinte (st absent) ou dans « divers ». */
  K.shell = (pts, w, st, x = 0, bevel = 0.05) => { const g = shellGeo(pts, w, lod, bevel); (st ? misc : paint).add(g, x ? mat(x, 0, 0) : null, st || { uv: 'keep' }); g.dispose(); };
  K.box = (t, w, h, d, x, y, z, st, rx = 0, ry = 0, rz = 0) => { const g = new THREE.BoxGeometry(w, h, d); tgt(t).add(g, mat(x, y, z, rx, ry, rz), styleOf(t, st)); g.dispose(); };
  K.rbox = (t, w, h, d, r, x, y, z, st) => { const g = new RoundedBoxGeometry(w, h, d, lod ? 1 : 2, r); tgt(t).add(g, mat(x, y, z), styleOf(t, st)); g.dispose(); };
  K.cyl = (t, r0, r1, h, seg, x, y, z, rx, ry, rz, st, open = false, th0 = 0, thL = Math.PI * 2) => { const g = new THREE.CylinderGeometry(r0, r1, h, lod ? Math.max(5, seg >> 1) : seg, 1, open, th0, thL); tgt(t).add(g, mat(x, y, z, rx, ry, rz), styleOf(t, st)); g.dispose(); };
  /** Quadrilatère (4 points [x,y,z]) orienté selon la normale n ; uvs optionnels (8 nombres). */
  K.quad = (t, P4, n, st, uvs) => {
    const [a, b, c, d] = P4;
    const cr = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
    const ok = cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] >= 0;
    const N = [...n, ...n, ...n], B = tgt(t);
    const tri = (i, j, k) => B.tri([...P4[i], ...P4[j], ...P4[k]], N, st, uvs ? [uvs[i * 2], uvs[i * 2 + 1], uvs[j * 2], uvs[j * 2 + 1], uvs[k * 2], uvs[k * 2 + 1]] : undefined);
    if (ok) { tri(0, 1, 2); tri(0, 2, 3); } else { tri(0, 2, 1); tri(0, 3, 2); }
  };
  /** Panneau sur les deux flancs (plans x = ±xs) : poly = 4 points [z, y] ; uvFn(z, y, s) → [u, v] optionnel. */
  K.side = (t, poly, xs, st, uvFn) => {
    for (const s of [-1, 1]) {
      const P4 = poly.map(([z, y]) => [s * xs, y, z]);
      K.quad(t, P4, [s, 0, 0], st, uvFn ? poly.flatMap(([z, y]) => uvFn(z, y, s)) : undefined);
    }
  };
  K.sideRect = (t, z0, z1, y0, y1, xs, st) => K.side(t, [[z0, y0], [z1, y0], [z1, y1], [z0, y1]], xs, st);
  /** Texte de l'atlas sur les deux flancs, lu à l'endroit des deux côtés. */
  K.sideText = (name, z0, z1, y0, y1, xs) => K.side('misc', [[z0, y0], [z1, y0], [z1, y1], [z0, y1]], xs, TEXT,
    (z, y, s) => textUV(name, s > 0 ? (z1 - z) / (z1 - z0) : (z - z0) / (z1 - z0), (y - y0) / (y1 - y0)));
  /** Panneau sur une face avant (dir = -1, plan z, normale -z) ou arrière (dir = +1). */
  K.face = (t, x0, x1, y0, y1, z, dir, st, uvs) => K.quad(t, [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], [0, 0, dir], st, uvs);
  K.faceText = (name, cx, cy, w, h, z, dir) => {
    const x0 = cx - w / 2, x1 = cx + w / 2, u = (x) => (dir > 0 ? (x - x0) / w : (x1 - x) / w);
    const P = [[x0, cy - h / 2], [x1, cy - h / 2], [x1, cy + h / 2], [x0, cy + h / 2]];
    K.face('misc', x0, x1, cy - h / 2, cy + h / 2, z, dir, TEXT, P.flatMap(([x, y]) => textUV(name, u(x), (y - (cy - h / 2)) / h)));
  };
  /** Fenêtre latérale : fond sombre + vitrage (HD) ; grille optionnelle (barreaux). */
  K.sideWindow = (poly, xs, opt = {}) => {
    K.side('misc', poly, xs + 0.004, WIN);
    if (!lod) K.side('glass', poly, xs + 0.008, GLASS_T);
    if (opt.grille && !lod) {
      const zs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
      const z0 = Math.min(...zs), z1 = Math.max(...zs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      for (const s of [-1, 1]) {
        const x = s * (xs + 0.03);
        for (let z = z0 + 0.09; z < z1 - 0.04; z += 0.11) K.box('misc', 0.018, y1 - y0, 0.018, x, (y0 + y1) / 2, z, DARK);
        for (const y of [y0 + 0.02, (y0 + y1) / 2, y1 - 0.02]) K.box('misc', 0.02, 0.025, z1 - z0, x, y, (z0 + z1) / 2, DARK);
      }
    }
  };
  /** Vitre sur une face (pare-brise vertical ou incliné) : 4 points [x,y,z] et normale. */
  K.pane = (P4, n, opt = {}) => {
    const off = (d) => P4.map((p) => [p[0] + n[0] * d, p[1] + n[1] * d, p[2] + n[2] * d]);
    K.quad('misc', off(0.004), n, WIN);
    if (!lod) K.quad('glass', off(0.009), n, GLASS_T);
    if (opt.grille && !lod) {
      // grillage de protection devant le pare-brise : montants et traverses sombres
      const [a, b, , d] = off(0.05), ex = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ey = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
      const lx = Math.hypot(...ex), ly = Math.hypot(...ey);
      const rot = new THREE.Matrix4().makeBasis(new THREE.Vector3(...ex).normalize(), new THREE.Vector3(...ey).normalize(), new THREE.Vector3(...n));
      const put = (u, v, w, h) => { const g = new THREE.BoxGeometry(w, h, 0.02); const m = new THREE.Matrix4().makeTranslation(a[0] + ex[0] * u + ey[0] * v, a[1] + ex[1] * u + ey[1] * v, a[2] + ex[2] * u + ey[2] * v).multiply(rot); misc.add(g, m, DARK); g.dispose(); };
      for (let k = 1; k < 12; k++) put(k / 12, 0.5, 0.016, ly);
      for (let k = 1; k < 6; k++) put(0.5, k / 6, lx, 0.016);
      put(0.5, 0.02, lx, 0.04); put(0.5, 0.98, lx, 0.04); put(0.01, 0.5, 0.04, ly); put(0.99, 0.5, 0.04, ly);
    }
  };
  /** Optique : paire symétrique (x > 0 puis miroir) sur une face (dir), avec boîtier sombre ; ch 'blink' = clignotants. */
  K.lamp = (x, y, w, h, z, dir, ch, color, housing = true) => {
    for (const s of [-1, 1]) {
      const c = ch === 'blink' ? (s > 0 ? CH.BLINK_R : CH.BLINK_L) : ch === 'beacon' ? (s > 0 ? CH.BEACON_R : CH.BEACON_L) : ch;
      if (housing) K.face('misc', s * x - w / 2 - 0.015, s * x + w / 2 + 0.015, y - h / 2 - 0.015, y + h / 2 + 0.015, z + dir * 0.004, dir, { color: 0x060708, rough: 0.2, metal: 0.2 });
      K.box('lights', w, h, 0.02, s * x, y, z + dir * 0.012, { color, ch: c });
    }
  };
  /** Plaque d'immatriculation (géométrie des optiques, canal PLATE, UV 0..1 replacées par le matériau). */
  K.plate = (y, z, dir) => {
    const w = 0.52, h = 0.11, x0 = -w / 2, x1 = w / 2, u = (x) => (dir > 0 ? (x - x0) / w : (x1 - x) / w);
    K.face('lights', x0, x1, y - h / 2, y + h / 2, z + dir * 0.01, dir, { color: 0xffffff, ch: CH.PLATE }, [u(x0), 0, u(x1), 0, u(x1), 1, u(x0), 1]);
  };
  /**
   * Essieu en z : roues (positions pour createMesh), garde-boue sombre et, en LOD, roues fusionnées.
   * opt : { R, W (pneu), dual, front, xOut (bord extérieur du pneu), guard: false }
   */
  K.axle = (z, opt) => {
    const R = opt.R, tw = opt.W, xo = opt.xOut ?? W / 2 - 0.035;
    const x = opt.dual ? xo - tw - 0.012 : xo - tw / 2;
    K.axles.push({ z, R, front: !!opt.front, dual: !!opt.dual, x });
    for (const s of [-1, 1]) K.wheelList.push({ x: s * x, y: R, z, R, front: !!opt.front, side: s, dual: !!opt.dual });
    if (opt.guard !== false) for (const s of [-1, 1]) {
      const gw = opt.dual ? 2 * tw + 0.08 : tw + 0.08;
      K.cyl('misc', R + 0.07, R + 0.07, gw, 16, s * (xo - gw / 2 + 0.03), R, z, 0, 0, Math.PI / 2, DARK, true, 0, Math.PI);
    }
    // essieu / pont (sombre)
    K.box('misc', 2 * x - 0.3, 0.14, 0.14, 0, R, z, DARK);
  };
  /** Rétroviseurs de poids lourd : bras + grand miroir de chaque côté. */
  K.mirrors = (z, y, xs) => {
    for (const s of [-1, 1]) {
      K.box('misc', 0.3, 0.035, 0.035, s * (xs + 0.13), y + 0.25, z + 0.05, PLASTIC);
      K.box('misc', 0.3, 0.035, 0.035, s * (xs + 0.13), y - 0.2, z + 0.05, PLASTIC);
      K.rbox('misc', 0.07, 0.48, 0.2, 0.02, s * (xs + 0.3), y, z, { color: 0x15161a, rough: 0.4, metal: 0.1 });
      if (!lod) K.face('misc', s * (xs + 0.3) - 0.075, s * (xs + 0.3) + 0.075, y - 0.2, y + 0.2, z + 0.101, 1, { color: 0xaab4c0, rough: 0.03, metal: 1 });
    }
    K.anchors.mirror = { x: xs + 0.25, y, z };
  };
  K.bar = (w, y, z, d = 0.3) => { if (!lod) addLightBar(lights, w, y, z, d); K.anchors.bar = { w, y, z }; };
  /** Feux bleus d'angle (canaux du gyrophare) : petits blocs posés sur un toit, à l'arrière ou à l'avant. */
  K.cornerBeacons = (x, y, z) => { if (lod) return; for (const s of [-1, 1]) K.rbox('lights', 0.2, 0.1, 0.16, 0.02, s * x, y + 0.05, z, { color: BEACON_C, ch: s < 0 ? CH.BEACON_L : CH.BEACON_R }); };
  return K;
}

// ---- éléments communs
/** Deux points d'un segment de profil [z, y] (fractions f0, f1) et sa normale sortante (vers l'avant et le haut). */
function onLine(p, q, f0, f1) {
  const at = (f) => [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
  const dz = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dz, dy);
  return [at(f0), at(f1), [0, dz / l, -dy / l]];
}
/** Cabine avancée (camion) : coque, pare-brise, vitres de portes, calandre, phares, pare-chocs, marchepieds. */
function truckCab(K, o) {
  const { zF, lod } = K, z0 = o.z0 ?? zF, z1 = z0 + o.len, yb = o.yb, yt = o.yt, w = o.w ?? K.W;
  const rk = o.rake ?? 0.12, hw = o.hw ?? 0.86;   // pare-brise : partie haute de la face avant, inclinée de rk sur hw
  K.shell([[z0, yb, 0.03], [z1, yb, 0], [z1, yt, 0.05], [z0 + rk, yt, 0.16], [z0, yt - hw, 0.06], [z0, yb + 0.2, 0.05]], w, null, 0, 0.07);
  const xs = w / 2;
  // pare-brise (légèrement incliné) : points pris sur la face
  const ya = yt - hw + 0.05, yw = yt - 0.13, zOn = (y) => z0 + rk * (y - (yt - hw)) / hw;
  const n = [0, rk, -hw].map((v) => v / Math.hypot(rk, hw));
  K.pane([[-xs + 0.12, ya, zOn(ya)], [xs - 0.12, ya, zOn(ya)], [xs - 0.12, yw, zOn(yw)], [-xs + 0.12, yw, zOn(yw)]], n, { grille: o.wsGrille });
  // bandeau avant sous le pare-brise, avec texte
  const fy0 = yb + (o.front?.y0 ?? 0.62), fy1 = yt - hw - 0.04;
  if (o.front) {
    K.face('misc', -xs + 0.08, xs - 0.08, fy0, fy1, z0 - 0.006, -1, { color: o.front.band, rough: 0.35, metal: 0.05 });
    const th = Math.min(0.26, fy1 - fy0 - 0.02);
    K.faceText(o.front.text, 0, (fy0 + fy1) / 2, Math.min(2 * xs - 0.4, th * 6.6), th, z0 - 0.01, -1);
  }
  // vitres de portes (et de cabine double)
  const yw0 = yt - 0.92, yw1 = yt - 0.14;
  K.sideWindow([[z0 + 0.22, yw0], [z0 + 1.0, yw0], [z0 + 1.0, yw1], [z0 + 0.3, yw1]], xs);
  if (o.crew) K.sideWindow([[z0 + 1.18, yw0], [z1 - 0.18, yw0], [z1 - 0.18, yw1], [z0 + 1.18, yw1]], xs);
  // intérieur deviné derrière les vitres : dossiers et appuie-tête, planche de bord, reflet du ciel en haut
  if (!lod) {
    const IN = { color: 0x272d34, rough: 0.9, metal: 0 }, SKY = { color: 0x1d2a35, rough: 0.5, metal: 0 }, m = 0.0065;
    const ws = (x0, x1, y0, y1, st, d = m, x2 = x0, x3 = x1) => K.quad('misc', [[x0, y0], [x1, y0], [x3, y1], [x2, y1]].map(([x, y]) => [x + n[0] * d, y + n[1] * d, zOn(y) + n[2] * d]), n, st);
    ws(-xs + 0.14, xs - 0.14, yw - 0.2, yw - 0.02, SKY, 0.0055); ws(-xs + 0.14, xs - 0.14, ya + 0.02, ya + 0.1, IN);
    for (const x of [-0.62, 0.62]) { ws(x - 0.24, x + 0.24, ya + 0.12, yw - 0.32, IN, m, x - 0.19, x + 0.19); ws(x - 0.11, x + 0.11, yw - 0.3, yw - 0.14, IN); }
    const door = (zz) => { K.side('misc', [[zz, yw0 + 0.02], [zz + 0.2, yw0 + 0.02], [zz + 0.26, yw1 - 0.27], [zz + 0.1, yw1 - 0.27]], xs + m, IN); K.side('misc', [[zz + 0.13, yw1 - 0.25], [zz + 0.24, yw1 - 0.25], [zz + 0.26, yw1 - 0.1], [zz + 0.15, yw1 - 0.1]], xs + m, IN); };
    door(z0 + 0.6); if (o.crew) door(z1 - 0.62);
  }
  // joints de portes et poignées
  if (!lod) {
    const seam = { color: 0x050505, rough: 0.9, metal: 0 };
    for (const zz of o.crew ? [z0 + 0.16, z0 + 1.08, z1 - 0.12] : [z0 + 0.16, z0 + 1.08]) K.sideRect('misc', zz - 0.006, zz + 0.006, yb + 0.05, yt - 0.06, xs + 0.003, seam);
    for (const zz of o.crew ? [z0 + 0.95, z1 - 0.3] : [z0 + 0.95]) K.sideRect('misc', zz - 0.12, zz, yw0 - 0.18, yw0 - 0.14, xs + 0.004, CHROME);
  }
  // calandre, phares, clignotants
  const gy0 = yb + 0.24, gy1 = yb + 0.56;
  K.face('misc', -xs + 0.35, xs - 0.35, gy0, gy1, z0 - 0.004, -1, { color: 0x15161a, rough: 0.5, metal: 0.2, fx: lod ? 0 : 1 }, lod ? undefined : [0, 0, 2.4, 0, 2.4, 0.6, 0, 0.6]);
  if (!lod) for (let y = gy0 + 0.06; y < gy1 - 0.02; y += 0.09) K.box('misc', 2 * xs - 0.78, 0.025, 0.03, 0, y, z0 - 0.015, CHROME);
  K.lamp(xs - 0.3, yb + 0.12, 0.34, 0.13, z0 - 0.06, -1, CH.HEAD, LED);
  K.lamp(xs - 0.3, yb + 0.12, 0.12, 0.05, z0 - 0.075, -1, CH.DRL, LED, false);
  K.lamp(xs - 0.08, yb + 0.12, 0.08, 0.1, z0 - 0.06, -1, 'blink', AMBER);
  // pare-chocs, marchepieds, dessous
  K.box('misc', 2 * xs, 0.36, 0.3, 0, yb - 0.2, z0 + 0.1, PLASTIC);
  if (!lod) K.box('misc', 2 * xs - 0.6, 0.06, 0.05, 0, yb - 0.26, z0 - 0.06, DARK);
  K.mirrors(z0 + 0.15, yt - 0.85, xs);
  K.anchors.cab = { z0, z1, yb, yt, w };
  K.anchors.head = { y: yb + 0.12, z: z0 };
}
/** Marchepieds sombres sous les portes (derrière la roue avant). */
function steps(K, z0, z1, yTop, xs) {
  K.box('misc', 0.18, 0.04, z1 - z0, xs - 0.09, yTop - 0.35, (z0 + z1) / 2, { color: 0x2a2c30, rough: 0.5, metal: 0.6 });
  K.box('misc', 0.18, 0.04, z1 - z0, xs - 0.09, yTop - 0.7, (z0 + z1) / 2, { color: 0x2a2c30, rough: 0.5, metal: 0.6 });
  K.box('misc', 0.04, 0.75, z1 - z0, xs - 0.17, yTop - 0.38, (z0 + z1) / 2, DARK);
}
/** Châssis : longerons et habillage sombre sous la caisse. */
function frame(K, z0, z1, y0, y1, w) {
  K.box('misc', w, y1 - y0, z1 - z0, 0, (y0 + y1) / 2, (z0 + z1) / 2, DARK);
}
/** Feux arrière de camion (bloc rouge + stop + recul + clignotant), plaque, pare-chocs. */
function truckRear(K, yl, xs, opt = {}) {
  const z = K.zR;
  K.lamp(xs - 0.22, yl, 0.24, 0.12, z, 1, CH.TAIL, TAILC);
  K.lamp(xs - 0.22, yl + 0.1, 0.24, 0.05, z, 1, CH.BRAKE, TAILC, false);
  K.lamp(xs - 0.46, yl, 0.12, 0.1, z, 1, CH.REVERSE, REVC);
  K.lamp(xs - 0.04, yl, 0.05, 0.12, z, 1, 'blink', AMBER, false);
  K.plate(yl - 0.02, z, 1);
  if (opt.bumper !== false) K.box('misc', 2 * xs - 0.1, 0.12, 0.12, 0, yl - 0.2, z - 0.02, PLASTIC);
  K.anchors.tail = { y: yl, z };
}
/** Rideau roulant (panneau alu à lames) sur les deux flancs. */
function shutter(K, z0, z1, y0, y1, xs) {
  K.sideRect('misc', z0, z1, y0, y1, xs + 0.004, ALU);
  if (K.lod) return;
  const lame = { color: 0x7d8289, rough: 0.5, metal: 0.6 };
  for (let y = y0 + 0.07; y < y1 - 0.03; y += 0.07) K.sideRect('misc', z0, z1, y - 0.006, y + 0.006, xs + 0.007, lame);
  K.sideRect('misc', z0 + 0.04, z1 - 0.04, y0 + 0.03, y0 + 0.08, xs + 0.012, { color: 0x2a2c30, rough: 0.4, metal: 0.7 });
}

/** Détails d'une cabine de camion : essuie-glaces, poignées montoirs, avertisseurs, antibrouillards, garde-boue, liseré. */
function cabTrim(K, z0, yb, yt, hw, xs, za) {
  const n = K.lod ? 5 : 9, r = 0.57;
  for (const s of [-1, 1]) for (let i = 0; i < n; i++) { // garde-boue avant : demi-anneau sombre au-dessus de la roue
    const a = Math.PI * (0.06 + 0.88 * (i + 0.5) / n);
    K.box('misc', 0.34, 0.03, Math.PI * r / n * 1.02, s * (xs - 0.13), 0.5 + Math.sin(a) * r, za + Math.cos(a) * r, DARK, a - Math.PI / 2 > 0 ? -(a - Math.PI / 2) : Math.PI / 2 - a);
  }
  K.face('misc', -xs + 0.05, xs - 0.05, yb - 0.1, yb - 0.06, z0 - 0.052, -1, { color: 0xf2d21a, rough: 0.35, metal: 0.05 });
  if (K.lod) return;
  const zg = z0 - 0.01;
  for (const s of [-1, 1]) {
    K.box('misc', 0.62, 0.022, 0.022, s * 0.38 - 0.1, yt - hw + 0.12, zg, DARK);          // balais
    K.box('misc', 0.03, 0.1, 0.03, s * 0.38 + 0.12, yt - hw + 0.06, zg, DARK);
    for (const z of [z0 + 0.12, z0 + 1.1]) K.cyl('misc', 0.014, 0.014, 0.62, 6, s * (xs + 0.045), yb + 0.72, z, 0, 0, 0, CHROME); // montoirs
    K.box('misc', 0.2, 0.1, 0.02, s * (xs - 0.42), yb - 0.22, z0 - 0.055, { color: 0xe8ebee, rough: 0.2, metal: 0.4 }); // antibrouillards
    K.cyl('misc', 0.045, 0.02, 0.4, 10, s * 0.62, yt + 0.06, z0 + 0.62, Math.PI / 2, 0, 0, CHROME); // avertisseurs deux tons
  }
  K.box('misc', 0.9, 0.05, 0.12, 0, yb - 0.4, z0 - 0.06, STEEL_D);
}
/** Plateau en tôle larmée (larmes en relief clair, HD seulement), rives, garde-corps bas et coffre central bas. */
function deck(K, z0, z1, y, xs) {
  const plate = { color: 0x8d9298, rough: 0.5, metal: 0.55 }, tear = { color: 0xc3c8cd, rough: 0.35, metal: 0.7 }, tube = { color: 0xd2d6da, rough: 0.4, metal: 0.55 };
  K.quad('misc', [[-xs + 0.05, y + 0.006, z0 + 0.03], [xs - 0.05, y + 0.006, z0 + 0.03], [xs - 0.05, y + 0.006, z1 - 0.04], [-xs + 0.05, y + 0.006, z1 - 0.04]], [0, 1, 0], plate);
  if (!K.lod) {
    const zt = 3.65, up = [0, 1, 0];
    let k = 0, row = 0;
    for (let z = z0 + 0.14; z < z1 - 0.1; z += 0.155, k = ++row) for (let x = -xs + 0.14 + (row & 1) * 0.08; x < xs - 0.1; x += 0.16) {
      k++;
      if ((Math.abs(x) < 0.42 && z < 2.1 && z > z0 + 0.6) || Math.hypot(x, z - zt) < 0.95) continue; // (sous le coffre, sous la tourelle)
      const s = k & 1 ? 1 : -1, a = 0.036, b = 0.011, h = y + 0.011;
      K.quad('misc', [[x - a, h, z - s * a], [x + b, h, z - s * b], [x + a, h, z + s * a], [x - b, h, z + s * b]], up, tear);
    }
  }
  // garde-corps bas, jusqu'à la zone balayée par la tourelle
  const za = z0 + 0.12, zb = 2.15, n = K.lod ? 3 : 5;
  for (const s of [-1, 1]) {
    const x = s * (xs - 0.06);
    for (let i = 0; i <= n; i++) K.cyl('misc', 0.017, 0.017, 0.3, 6, x, y + 0.15, za + (zb - za) * i / n, 0, 0, 0, tube);
    K.cyl('misc', 0.02, 0.02, zb - za, 6, x, y + 0.3, (za + zb) / 2, Math.PI / 2, 0, 0, tube);
    if (!K.lod) K.cyl('misc', 0.013, 0.013, zb - za, 5, x, y + 0.16, (za + zb) / 2, Math.PI / 2, 0, 0, tube);
    K.box('misc', 0.04, 0.06, z1 - z0 - 0.1, s * (xs - 0.03), y + 0.02, (z0 + z1) / 2, tube);
  }
  // coffre central bas (matériel), sous l'échelle : couvercles et poignées
  K.rbox('misc', 0.78, 0.34, 2.55, 0.03, 0, y + 0.17, 0.75, { color: 0xc8102e, rough: 0.32, metal: 0.05 });
  if (!K.lod) for (let i = 0; i < 3; i++) { K.box('misc', 0.7, 0.012, 0.76, 0, y + 0.345, -0.08 + i * 0.83, plate); K.box('misc', 0.16, 0.03, 0.03, 0, y + 0.365, 0.2 + i * 0.83, DARK); }
}

// ---- modèles
const BOX_DEFS = {
  // Fourgon de police : grand utilitaire blanc, bande bleue liserée de rouge, vitres latérales grillagées, pare-brise grillagé.
  police_fourgon: {
    kind: 'box', wheelR: 0.37, tireW: 0.23, wheel: { style: 'cap', rimRatio: 0.6 }, plateIdx: 0, paint: 'solid',
    build(K) {
      const { zF, zR, W } = K, R = 0.37, aF = zF + 0.98, aR = zR - 1.2, Ra = R + 0.07;
      const yb = 0.4, xs = W / 2;
      K.shell([[zF, yb + 0.02, 0.04], { arch: [aF, R, Ra] }, { arch: [aR, R, Ra] }, [zR, yb, 0.03], [zR, 2.4, 0.08], [zF + 1.72, 2.43, 0.3], [zF + 1.0, 1.25, 0.12], [zF + 0.14, 1.05, 0.12], [zF, 0.82, 0.06]], W);
      K.axle(aF, { R, W: 0.23, front: true, guard: false }); K.axle(aR, { R, W: 0.23, guard: false });
      // pare-brise incliné (grillagé)
      const [pa, pb, n] = onLine([zF + 1.0, 1.25], [zF + 1.72, 2.43], 0.1, 0.76);
      K.pane([[-xs + 0.13, pa[1], pa[0]], [xs - 0.13, pa[1], pa[0]], [xs - 0.16, pb[1], pb[0]], [-xs + 0.16, pb[1], pb[0]]], n, { grille: true });
      // vitres : portes avant, porte latérale et custode grillagées
      K.sideWindow([[zF + 1.28, 1.36], [zF + 2.05, 1.36], [zF + 2.05, 2.18], [zF + 1.78, 2.18]], xs);
      K.sideWindow([[zF + 2.3, 1.4], [zF + 3.3, 1.4], [zF + 3.3, 2.12], [zF + 2.3, 2.12]], xs, { grille: true });
      K.sideWindow([[zF + 3.45, 1.4], [zR - 0.25, 1.4], [zR - 0.25, 2.12], [zF + 3.45, 2.12]], xs, { grille: true });
      // livrée : bande bleue + liseré rouge, POLICE sur la porte latérale, à l'arrière et au-dessus du pare-brise
      K.sideRect('misc', zF + 0.08, zR - 0.03, 0.86, 1.08, xs + 0.003, { color: BLUE, rough: 0.35, metal: 0.05 });
      K.sideRect('misc', zF + 0.08, zR - 0.03, 0.8, 0.83, xs + 0.003, { color: RED, rough: 0.35, metal: 0.05 });
      K.sideText('police', zF + 2.2, zF + 3.6, 0.875, 1.065, xs + 0.006);
      K.face('misc', -xs + 0.05, xs - 0.05, 0.86, 1.08, zR + 0.003, 1, { color: BLUE, rough: 0.35, metal: 0.05 });
      K.faceText('police', 0, 0.97, 1.1, 0.17, zR + 0.006, 1);
      // portes arrière : vitres et joint central
      K.face('misc', -xs + 0.15, -0.08, 1.45, 2.1, zR + 0.004, 1, WIN); K.face('misc', 0.08, xs - 0.15, 1.45, 2.1, zR + 0.004, 1, WIN);
      if (!K.lod) K.face('misc', -0.006, 0.006, yb + 0.1, 2.32, zR + 0.005, 1, DARK);
      // calandre, phares, feux
      K.face('misc', -0.55, 0.55, 0.62, 0.86, zF + 0.035, -1, { color: 0x15161a, rough: 0.5, metal: 0.2, fx: K.lod ? 0 : 1 }, K.lod ? undefined : [0, 0, 1.8, 0, 1.8, 0.4, 0, 0.4]);
      K.lamp(0.78, 0.96, 0.3, 0.12, zF + 0.1, -1, CH.HEAD, LED);
      K.lamp(0.78, 0.89, 0.24, 0.025, zF + 0.075, -1, CH.DRL, LED, false);
      K.lamp(0.95, 0.94, 0.06, 0.1, zF + 0.08, -1, 'blink', AMBER, false);
      K.lamp(0.3, 0.7, 0.07, 0.035, zF - 0.012, -1, 'beacon', BEACON_C, false);
      K.box('misc', W - 0.04, 0.3, 0.16, 0, 0.52, zF + 0.06, PLASTIC);
      K.box('misc', W - 0.04, 0.24, 0.14, 0, 0.5, zR - 0.04, PLASTIC);
      K.lamp(xs - 0.1, 1.25, 0.12, 0.32, zR, 1, CH.TAIL, TAILC);
      K.lamp(xs - 0.1, 1.08, 0.12, 0.06, zR, 1, CH.REVERSE, REVC, false);
      K.lamp(xs - 0.1, 1.45, 0.12, 0.07, zR, 1, 'blink', AMBER, false);
      K.lamp(xs - 0.1, 1.33, 0.12, 0.06, zR, 1, CH.BRAKE, TAILC, false);
      K.plate(0.5, zR + 0.03, 1); K.plate(0.52, zF - 0.025, -1);
      K.cornerBeacons(xs - 0.2, 2.4, zR - 0.15);
      frame(K, zF + 0.4, zR - 0.3, 0.3, yb + 0.05, W - 0.5);
      K.mirrors(zF + 1.25, 1.65, xs);
      K.bar(1.5, 2.43, zF + 2.05);
      K.anchors.cab = { z0: zF + 1.0, z1: zF + 2.2, yb: 0.45, yt: 2.43, w: W };
      K.anchors.head = { y: 0.96, z: zF + 0.1 }; K.anchors.tail = { y: 1.25, z: zR };
      K.anchors.seatY = 0.95;
    },
  },
  // Camion de police (unité de maintien de l'ordre) : bleu nuit, cabine avancée, caisse vitrée grillagée, roues jumelées,
  // double essieu arrière, grande rampe.
  police_camion: {
    kind: 'box', wheelR: 0.5, tireW: 0.3, wheel: { style: 'five', rimRatio: 0.58, rimColor: 0xb4b8bd, dish: 0.07 }, plateIdx: 0, paint: 'solid',
    build(K) {
      const { zF, zR, W } = K, R = 0.5, xs = W / 2;
      const a1 = zF + 1.45, a2 = zF + 5.55, a3 = zF + 6.9;
      truckCab(K, { len: 2.15, yb: 1.12, yt: 3.0, wsGrille: true, front: { band: NAVY_BAND, text: 'police' } });
      const zb0 = zF + 2.2;
      K.shell([[zb0, 1.12], [zR, 1.12], [zR, 3.12, 0.06], [zb0, 3.12, 0.06]], W, null, 0, 0.05);
      // jupes de caisse entre les roues
      K.shell([[zb0, 0.62], [a2 - 0.66, 0.62], [a2 - 0.66, 1.14], [zb0, 1.14]], W - 0.06, null, 0, 0.03);
      K.shell([[a3 + 0.66, 0.62], [zR, 0.62], [zR, 1.14], [a3 + 0.66, 1.14]], W - 0.06, null, 0, 0.03);
      steps(K, zF + 0.25, zF + 1.0 - 0.05, 1.12, xs);
      K.axle(a1, { R, W: 0.3, front: true }); K.axle(a2, { R, W: 0.28, dual: true }); K.axle(a3, { R, W: 0.28, dual: true });
      frame(K, zF + 0.3, zR - 0.2, 0.55, 1.12, W - 0.6);
      // fenêtres grillagées de la caisse
      for (let k = 0; k < 4; k++) { const z0 = zb0 + 0.35 + k * 1.52; K.sideWindow([[z0, 2.0], [z0 + 1.2, 2.0], [z0 + 1.2, 2.72], [z0, 2.72]], xs, { grille: true }); }
      // livrée : bande bleue liserée de blanc, POLICE en grand
      K.sideRect('misc', zF + 0.02, zR - 0.02, 1.48, 1.78, xs + 0.003, { color: NAVY_BAND, rough: 0.35, metal: 0.05 });
      K.sideRect('misc', zF + 0.02, zR - 0.02, 1.42, 1.45, xs + 0.003, { color: WHITE, rough: 0.35, metal: 0.05 });
      K.sideRect('misc', zF + 0.02, zR - 0.02, 1.81, 1.84, xs + 0.003, { color: WHITE, rough: 0.35, metal: 0.05 });
      K.sideText('police', zb0 + 1.6, zb0 + 3.7, 1.495, 1.765, xs + 0.006);
      // arrière : porte, vitre grillagée, échelle d'accès
      K.face('misc', -0.5, 0.5, 1.2, 2.95, zR + 0.004, 1, { color: 0x16223f, rough: 0.5, metal: 0.1 });
      K.face('misc', -0.35, 0.35, 2.2, 2.75, zR + 0.008, 1, WIN);
      K.faceText('police', 0, 1.63, 0.9, 0.15, zR + 0.008, 1);
      truckRear(K, 0.82, xs);
      K.cornerBeacons(xs - 0.22, 3.12, zR - 0.15);
      K.bar(2.0, 3.0, zF + 0.75, 0.32);
      K.anchors.seatY = 1.55;
    },
  },
  // VSAV : ambulance des pompiers, cabine d'utilitaire + cellule sanitaire carrée, rouge, bandes blanches.
  pompier_vsav: {
    kind: 'box', wheelR: 0.37, tireW: 0.23, wheel: { style: 'cap', rimRatio: 0.6 }, plateIdx: 1, paint: 'solid',
    build(K) {
      const { zF, zR, W } = K, R = 0.37, aF = zF + 0.98, aR = zR - 1.55, Ra = R + 0.07, xs = W / 2, wc = W - 0.16, xc = wc / 2;
      const zc1 = zF + 2.15;
      // cabine (nez court, pare-brise incliné)
      K.shell([[zF, 0.42, 0.04], { arch: [aF, R, Ra] }, [zc1, 0.42], [zc1, 2.35, 0.04], [zF + 1.72, 2.38, 0.22], [zF + 1.0, 1.25, 0.12], [zF + 0.14, 1.05, 0.12], [zF, 0.82, 0.06]], wc);
      // cellule
      K.shell([[zc1 + 0.04, 0.62], { arch: [aR, R, Ra] }, [zR, 0.62, 0.03], [zR, 2.86, 0.08], [zc1 + 0.04, 2.86, 0.08]], W, null, 0, 0.06);
      K.axle(aF, { R, W: 0.23, front: true, guard: false, xOut: xc - 0.02 }); K.axle(aR, { R, W: 0.23, guard: false, xOut: xs - 0.04 });
      const [pa, pb, n] = onLine([zF + 1.0, 1.25], [zF + 1.72, 2.38], 0.1, 0.8);
      K.pane([[-xc + 0.13, pa[1], pa[0]], [xc - 0.13, pa[1], pa[0]], [xc - 0.16, pb[1], pb[0]], [-xc + 0.16, pb[1], pb[0]]], n);
      K.sideWindow([[zF + 1.28, 1.36], [zF + 2.0, 1.36], [zF + 2.0, 2.15], [zF + 1.78, 2.15]], xc);
      // cellule : petite vitre dépolie, porte latérale
      K.side('misc', [[zc1 + 0.35, 1.6], [zc1 + 1.15, 1.6], [zc1 + 1.15, 2.3], [zc1 + 0.35, 2.3]], xs + 0.004, { color: 0xd9dde2, rough: 0.6, metal: 0 });
      if (!K.lod) for (const zz of [zc1 + 0.3, zc1 + 1.2]) K.sideRect('misc', zz - 0.006, zz + 0.006, 0.7, 2.7, xs + 0.003, DARK);
      // livrée : bandes blanches, POMPIERS
      const band = { color: 0xf4f4f2, rough: 0.35, metal: 0.05 };
      K.sideRect('misc', zc1 + 0.06, zR - 0.02, 1.08, 1.36, xs + 0.003, band);
      K.sideRect('misc', zF + 0.15, zc1, 1.08, 1.2, xc + 0.003, band);
      K.sideText('pompiers', zc1 + 1.35, zR - 0.25, 1.1, 1.34, xs + 0.006);
      K.sideRect('misc', zc1 + 0.06, zR - 0.02, 2.62, 2.7, xs + 0.003, band);
      K.face('misc', -xs + 0.05, xs - 0.05, 1.08, 1.36, zR + 0.003, 1, band);
      K.faceText('pompiers', 0, 1.22, 1.2, 0.2, zR + 0.006, 1);
      K.face('misc', -0.006, 0.006, 0.7, 2.75, zR + 0.005, 1, DARK);
      K.face('misc', -xs + 0.2, -0.1, 1.6, 2.3, zR + 0.004, 1, { color: 0xd9dde2, rough: 0.6, metal: 0 }); K.face('misc', 0.1, xs - 0.2, 1.6, 2.3, zR + 0.004, 1, { color: 0xd9dde2, rough: 0.6, metal: 0 });
      // face avant de la cellule au-dessus de la cabine : feux bleus
      K.cornerBeacons(xs - 0.18, 2.86, zc1 + 0.15);
      K.cornerBeacons(xs - 0.18, 2.86, zR - 0.15);
      // optiques
      K.face('misc', -0.5, 0.5, 0.62, 0.86, zF + 0.035, -1, { color: 0x15161a, rough: 0.5, metal: 0.2, fx: K.lod ? 0 : 1 }, K.lod ? undefined : [0, 0, 1.8, 0, 1.8, 0.4, 0, 0.4]);
      K.lamp(0.72, 0.96, 0.3, 0.12, zF + 0.1, -1, CH.HEAD, LED);
      K.lamp(0.72, 0.89, 0.24, 0.025, zF + 0.075, -1, CH.DRL, LED, false);
      K.lamp(0.3, 0.7, 0.07, 0.035, zF - 0.012, -1, 'beacon', BEACON_C, false);
      K.box('misc', wc - 0.02, 0.3, 0.16, 0, 0.52, zF + 0.06, PLASTIC);
      K.box('misc', W - 0.06, 0.22, 0.14, 0, 0.55, zR - 0.03, PLASTIC);
      K.lamp(xs - 0.1, 1.55, 0.12, 0.3, zR, 1, CH.TAIL, TAILC);
      K.lamp(xs - 0.1, 0.92, 0.12, 0.08, zR, 1, CH.REVERSE, REVC);
      K.lamp(xs - 0.1, 1.76, 0.12, 0.07, zR, 1, 'blink', AMBER, false);
      K.lamp(xs - 0.1, 1.64, 0.12, 0.06, zR, 1, CH.BRAKE, TAILC, false);
      K.plate(0.55, zR + 0.04, 1); K.plate(0.52, zF - 0.025, -1);
      frame(K, zF + 0.4, zR - 0.3, 0.3, 0.64, W - 0.6);
      K.mirrors(zF + 1.25, 1.65, xc);
      K.bar(1.4, 2.38, zF + 1.95, 0.26);
      K.anchors.cab = { z0: zF + 1.0, z1: zc1, yb: 0.45, yt: 2.38, w: wc };
      K.anchors.head = { y: 0.96, z: zF + 0.1 }; K.anchors.tail = { y: 1.55, z: zR };
      K.anchors.seatY = 0.95;
    },
  },
  // Fourgon pompe-tonne : cabine double avancée, caisse à rideaux roulants, bandes blanches, échelle sur le toit.
  pompier_fpt: {
    kind: 'box', wheelR: 0.5, tireW: 0.3, wheel: { style: 'five', rimRatio: 0.58, rimColor: 0xd4d7da, dish: 0.07 }, plateIdx: 2, paint: 'solid',
    build(K) {
      const { zF, zR, W } = K, R = 0.5, xs = W / 2, a1 = zF + 1.5, a2 = zF + 5.4, Ra = R + 0.1;
      truckCab(K, { len: 2.6, yb: 1.12, yt: 3.0, crew: true, front: { band: 0xf4f4f2, text: 'pompiers' } });
      const zb0 = zF + 2.66;
      K.shell([[zb0, 0.62], { arch: [a2, R, Ra] }, [zR, 0.62], [zR, 3.0, 0.05], [zb0, 3.0, 0.05]], W, null, 0, 0.05);
      steps(K, zF + 0.25, zF + 1.0, 1.12, xs); steps(K, zF + 2.05, zF + 2.5, 1.12, xs);
      K.axle(a1, { R, W: 0.3, front: true }); K.axle(a2, { R, W: 0.28, dual: true });
      frame(K, zF + 0.3, zR - 0.2, 0.55, 1.12, W - 0.6);
      // rideaux : deux devant la roue, un au-dessus, un derrière
      shutter(K, zb0 + 0.1, zb0 + 1.0, 0.75, 2.62, xs); shutter(K, zb0 + 1.08, a2 - Ra - 0.06, 0.75, 2.62, xs);
      shutter(K, a2 - Ra + 0.05, a2 + Ra - 0.05, 1.3, 2.62, xs); shutter(K, a2 + Ra + 0.06, zR - 0.1, 0.75, 2.62, xs);
      // livrée
      const band = { color: 0xf4f4f2, rough: 0.35, metal: 0.05 };
      K.sideRect('misc', zb0 + 0.04, zR - 0.02, 2.68, 2.96, xs + 0.003, band);
      K.sideText('pompiers', zb0 + 1.0, zb0 + 3.1, 2.695, 2.945, xs + 0.006);
      K.sideRect('misc', zF + 0.1, zF + 2.55, 1.5, 1.62, xs + 0.003, band);
      // toit : échelle à coulisse et dévidoir
      if (!K.lod) {
        for (const s of [-1, 1]) K.box('misc', 0.05, 0.07, 4.6, s * 0.28, 3.1, zb0 + 2.65, ALU);
        for (let z = zb0 + 0.45; z < zb0 + 4.9; z += 0.3) K.box('misc', 0.56, 0.03, 0.03, 0, 3.1, z, ALU);
      }
      K.rbox('misc', 1.2, 0.16, 0.7, 0.03, 0, 3.08, zR - 0.5, { color: 0x2a2c30, rough: 0.5, metal: 0.4 });
      // arrière : rideau et feux
      K.face('misc', -xs + 0.12, xs - 0.12, 1.0, 2.85, zR + 0.004, 1, ALU);
      if (!K.lod) for (let y = 1.07; y < 2.8; y += 0.07) K.face('misc', -xs + 0.12, xs - 0.12, y - 0.006, y + 0.006, zR + 0.007, 1, { color: 0x7d8289, rough: 0.5, metal: 0.6 });
      truckRear(K, 0.78, xs);
      K.cornerBeacons(xs - 0.2, 3.0, zR - 0.15);
      K.bar(2.0, 3.0, zF + 0.75, 0.32);
      K.anchors.seatY = 1.55;
    },
  },
  // Grande échelle : cabine basse en retrait, plateau en tôle larmée avec garde-corps, coffres à rideaux, support de route.
  // La tourelle, l'échelle, la nacelle et les stabilisateurs sont dans aerial.js (def.aerial) : c'est la même échelle, posée
  // au-dessus de la cabine ou dressée.
  pompier_echelle: {
    kind: 'box', aerial: true, wheelR: 0.5, tireW: 0.3, wheel: { style: 'five', rimRatio: 0.58, rimColor: 0xd4d7da, dish: 0.07 }, plateIdx: 0, paint: 'solid',
    build(K) {
      const { zF, zR, W, lod } = K, R = 0.5, xs = W / 2, a1 = zF + 1.55, a2 = zF + 6.1, a3 = zF + 7.45, Ra = R + 0.1;
      const zc = zF + 0.45, yt = DECK_Y; // la nacelle dépasse un peu devant la cabine, en retrait de 45 cm dans le gabarit
      truckCab(K, { z0: zc, len: 2.4, yb: 1.08, yt: 2.6, hw: 0.72, crew: true, front: { band: 0xf4f4f2, text: 'pompiers', y0: 0.6 } });
      const zb0 = zc + 2.46;
      cabTrim(K, zc, 1.08, 2.6, 0.72, xs, a1);
      K.shell([[zb0, 0.62], { arch: [a2, R, Ra] }, { arch: [a3, R, Ra] }, [zR, 0.62], [zR, yt, 0.03], [zb0, yt, 0.03]], W, null, 0, 0.04);
      steps(K, zc + 0.08, zc + 0.42, 1.08, xs); steps(K, zc + 1.8, zc + 2.3, 1.08, xs);
      K.axle(a1, { R, W: 0.3, front: true }); K.axle(a2, { R, W: 0.28, dual: true }); K.axle(a3, { R, W: 0.28, dual: true });
      frame(K, zc + 0.3, zR - 0.2, 0.55, 1.08, W - 0.6);
      // coffres à rideaux, puis logements des stabilisateurs (z de JACKS, aerial.js)
      const y0 = 0.72, y1 = 1.46;
      shutter(K, -1.55, -0.6, y0, y1, xs); shutter(K, -0.5, a2 - Ra - 0.06, y0, y1, xs);
      shutter(K, a3 + Ra + 0.08, 4.28, y0, y1, xs);
      for (const z of [-1.8, 4.5]) K.sideRect('misc', z - 0.15, z + 0.15, 0.66, 1.06, xs + 0.003, DARK);
      // livrée : bande blanche sous le plateau, liseré jaune réfléchissant, POMPIERS au-dessus des roues
      const band = { color: 0xf4f4f2, rough: 0.35, metal: 0.05 };
      K.sideRect('misc', zb0 + 0.04, zR - 0.02, 1.5, 1.66, xs + 0.003, band);
      K.sideRect('misc', zb0 + 0.04, zR - 0.02, 1.475, 1.5, xs + 0.003, { color: 0xf2d21a, rough: 0.35, metal: 0.05 });
      K.sideRect('misc', zc + 0.1, zc + 2.35, 1.44, 1.56, xs + 0.003, band);
      K.sideText('pompiers', a2 - Ra + 0.1, a3 + Ra - 0.1, 1.15, 1.44, xs + 0.006);
      deck(K, zb0, zR, yt, xs);
      // support de route : portique jaune et noir derrière la cabine, berceau en caoutchouc sous l'échelle
      const zs = zb0 + 0.3, top = DECK_Y + 0.96 + 0.05;
      for (const s of [-1, 1]) {
        K.box('misc', 0.09, top - yt - 0.05, 0.09, s * 0.5, (top + yt) / 2 - 0.02, zs, { color: 0xf2b90c, rough: 0.5, metal: 0.05 });
        for (let k = 0; k < 3; k++) K.box('misc', 0.094, 0.1, 0.094, s * 0.5, yt + 0.22 + k * 0.24, zs, DARK);
        if (!lod) K.box('misc', 0.06, 0.95, 0.06, s * 0.5, yt + 0.4, zs + 0.3, STEEL_D, 0.62);
        K.box('misc', 0.1, 0.16, 0.16, s * 0.62, top + 0.04, zs, DARK);
      }
      K.box('misc', 1.34, 0.08, 0.14, 0, top - 0.05, zs, STEEL_D);
      // arrière : hayon alu, feux, échelle d'accès au plateau
      K.face('misc', -xs + 0.62, xs - 0.12, 0.95, 1.5, zR + 0.004, 1, ALU);
      if (!lod) for (let y = 1.02; y < 1.47; y += 0.07) K.face('misc', -xs + 0.62, xs - 0.12, y - 0.006, y + 0.006, zR + 0.007, 1, { color: 0x7d8289, rough: 0.5, metal: 0.6 });
      K.face('misc', -xs + 0.05, xs - 0.05, 1.53, 1.67, zR + 0.004, 1, band);
      K.faceText('pompiers', 0.2, 1.6, 0.9, 0.125, zR + 0.008, 1);
      for (const x of [-xs + 0.12, -xs + 0.5]) K.box('misc', 0.035, 1.5, 0.035, x, 1.28, zR + 0.05, STEEL_D);
      for (let y = 0.62; y < 1.95; y += 0.27) K.box('misc', 0.38, 0.03, 0.05, -xs + 0.31, y, zR + 0.05, ALU);
      truckRear(K, 0.76, xs);
      K.cornerBeacons(xs - 0.16, yt, zR - 0.12);
      // deux demi-rampes, de part et d'autre de l'échelle couchée
      if (!lod) for (const s of [-1, 1]) addLightBar(K.lights, 0.48, 2.6, zc + 1.0, 0.3, s * 0.97);
      K.anchors.bar = { w: 1.9, y: 2.6, z: zc + 1.0 };
      K.anchors.seatY = 1.45;
    },
  },
  // Camion feux de forêt : 4×4 haut sur pattes, gros pneus simples, cabine double protégée (arceaux), citerne arrondie.
  pompier_ccf: {
    kind: 'box', wheelR: 0.56, tireW: 0.4, wheel: { style: 'five', rimRatio: 0.5, rimColor: 0xd4d7da, dish: 0.06 }, plateIdx: 1, paint: 'solid',
    build(K) {
      const { zF, zR, W, lod } = K, R = 0.56, xs = W / 2, a1 = zF + 1.35, a2 = zF + 4.95;
      truckCab(K, { len: 2.35, yb: 1.38, yt: 3.0, hw: 0.72, crew: true, rake: 0.08, front: { band: 0xf4f4f2, text: 'pompiers' } });
      const zb0 = zF + 2.45;
      // citerne arrondie posée sur un faux-châssis
      K.shell([[zb0, 1.4], [zR, 1.4], [zR, 2.72, 0.32], [zb0, 2.72, 0.32]], W - 0.06, null, 0, 0.16);
      K.box('misc', W - 0.3, 0.14, zR - zb0, 0, 1.33, (zb0 + zR) / 2, DARK);
      steps(K, zF + 0.3, zF + 0.95, 1.38, xs); steps(K, zF + 1.85, zF + 2.25, 1.38, xs);
      K.axle(a1, { R, W: 0.4, front: true }); K.axle(a2, { R, W: 0.4 });
      frame(K, zF + 0.35, zR - 0.3, 0.88, 1.38, W - 0.9);
      // ponts et différentiels (garde au sol visible)
      for (const z of [a1, a2]) K.cyl('misc', 0.18, 0.18, 0.3, 12, 0, R, z, 0, 0, 0, DARK);
      // livrée
      const band = { color: 0xf4f4f2, rough: 0.35, metal: 0.05 };
      K.sideRect('misc', zF + 0.1, zF + 2.3, 1.75, 1.87, xs + 0.003, band);
      K.sideRect('misc', zb0 + 0.06, zR - 0.15, 1.72, 2.02, xs - 0.03 + 0.003, band);
      K.sideText('pompiers', zb0 + 0.55, zR - 0.55, 1.735, 2.005, xs - 0.03 + 0.006);
      // arceaux de protection sur la cabine, pare-buffle
      const tube = { color: 0x1a1b1e, rough: 0.4, metal: 0.6 };
      for (const s of [-1, 1]) {
        K.box('misc', 0.07, 0.07, 2.2, s * (xs - 0.12), 3.12, zF + 1.2, tube);
        for (const z of [zF + 0.2, zF + 2.25]) K.box('misc', 0.07, 0.2, 0.07, s * (xs - 0.12), 3.05, z, tube);
      }
      for (const z of [zF + 0.2, zF + 2.25]) K.box('misc', W - 0.24, 0.07, 0.07, 0, 3.12, z, tube);
      K.box('misc', W - 0.2, 0.08, 0.08, 0, 1.05, zF - 0.12, tube);
      K.box('misc', W - 0.6, 0.08, 0.08, 0, 0.7, zF - 0.12, tube);
      for (const s of [-1, 1]) K.box('misc', 0.08, 0.5, 0.08, s * 0.55, 0.88, zF - 0.12, tube);
      // dévidoir et coffre arrière
      K.cyl('misc', 0.22, 0.22, 1.1, 16, 0, 2.92, zR - 0.7, 0, 0, Math.PI / 2, { color: 0x262729, rough: 0.6, metal: 0.2 });
      if (!lod) for (const s of [-1, 1]) K.cyl('misc', 0.25, 0.25, 0.05, 16, s * 0.57, 2.92, zR - 0.7, 0, 0, Math.PI / 2, { color: 0xb0b4b8, rough: 0.4, metal: 0.8 });
      K.face('misc', -xs + 0.3, xs - 0.3, 1.55, 2.45, zR + 0.004, 1, ALU);
      truckRear(K, 1.12, xs - 0.05);
      K.cornerBeacons(xs - 0.25, 2.72, zR - 0.3);
      K.bar(1.9, 3.0, zF + 1.2, 0.3);
      K.anchors.seatY = 1.8;
    },
  },
};

export const SERVICE_DEFS = { ...CAR_DEFS };
for (const [id, d] of Object.entries(BOX_DEFS)) SERVICE_DEFS[id] = { ...d, cabin: {}, lightBar: true };

/**
 * Construit les géométries d'un fourgon / camion (même forme de sortie que buildCar, plus `info` : ancrages pour
 * models.js). `shared` (construction LOD) : réutilise les optiques de la version HD.
 */
export function buildBox(spec, def, lod = false, shared = null) {
  const K = makeKit(spec, def, lod);
  def.build(K);
  const R = def.wheelR, tw = def.tireW;
  const wopt = { R, W: tw, ...(def.wheel || {}) };
  let wheelGeo = null, wheelGeoDual = null;
  const dx = tw / 2 + 0.006;
  if (lod) {
    for (const w of K.wheelList) {
      const m = mat(w.x, w.y, w.z, 0, w.side > 0 ? 0 : Math.PI, 0);
      if (w.dual) { addWheel(K.misc, { ...wopt, lod: true }, m.clone().multiply(mat(dx))); addWheel(K.misc, { ...wopt, lod: true }, m.clone().multiply(mat(-dx))); }
      else addWheel(K.misc, { ...wopt, lod: true }, m);
      // jante du loin : disque gris, moyeu et creux sombres (un disque clair uni se voyait comme une assiette)
      const e = tw / 2 + (w.dual ? dx : 0) + 0.012;
      for (const [r, st, d] of [[0.56, { color: 0x4a4f55, rough: 0.6, metal: 0.4 }, 0], [0.42, { color: 0xa4aab0, rough: 0.45, metal: 0.5 }, 0.004], [0.17, DARK, 0.008]]) { const g = new THREE.CircleGeometry(w.R * r, 10); g.rotateY(Math.PI / 2); K.misc.add(g, m.clone().multiply(mat(e + d, 0, 0)), st); g.dispose(); }
    }
  } else {
    const b = new GeoBuilder(); addWheel(b, wopt, null); wheelGeo = b.build(['uv', 'color', 'pbr']);
    if (K.wheelList.some((w) => w.dual)) {
      const d = new GeoBuilder(); addWheel(d, wopt, mat(dx)); addWheel(d, { ...wopt, lod: true }, mat(-dx));
      wheelGeoDual = d.build(['uv', 'color', 'pbr']);
    }
  }
  // ordre attendu : [AVG, AVD, ARG, ARD, …essieux supplémentaires]
  const wheels = K.wheelList.map((w) => ({ ...w, geo: w.dual && wheelGeoDual ? wheelGeoDual : null }));
  const out = shared?.out || { lights: K.lights };
  return {
    P: shared?.P || { anchors: K.anchors, axles: K.axles }, out, wheels, wheelGeo,
    paint: K.paint.build(['uv']),
    misc: K.misc.build(['uv', 'color', 'pbr']),
    lights: shared ? null : K.lights.build(['uv', 'color', 'lch']),
    glass: lod ? null : K.glass.build(['color', 'pbr']),
  };
}

/** Informations d'ancrage (physique, effets, dégâts, gyrophare) d'un fourgon / camion. */
export function boxInfo(spec, def, hi, lo, plateCount) {
  const A = hi.P.anchors, ax = hi.P.axles, L = spec.length, W = spec.width;
  const zFa = ax[0].z, rear = ax.filter((a) => !a.front), zRa = rear.reduce((s, a) => s + a.z, 0) / rear.length;
  const cab = A.cab, xs = cab.w / 2, zN = (A.head?.z ?? -L / 2) > -L / 2 + 0.3 ? A.head.z : -L / 2; // face avant (cabine en retrait sous la nacelle : grande échelle)
  const seat = { x: -Math.min(0.55, xs * 0.5), y: A.seatY ?? cab.yb + 0.4, z: cab.z0 + 0.95 };
  const triCount = (g) => (g ? g.attributes.position.count / 3 : 0);
  const wheelTris = hi.wheels.reduce((s, w) => s + triCount(w.geo || hi.wheelGeo), 0);
  return {
    wheelbase: zRa - zFa, cgToFront: -zFa, cgToRear: zRa,
    wheelR: def.wheelR, track: Math.abs(hi.wheels[0].x) * 2,
    noseZ: zN, tailZ: L / 2,
    headY: Math.min(A.head?.y ?? 1, 1.3),
    seat, wheelPos: { x: seat.x, y: seat.y + 0.36, z: seat.z - 0.36, r: 0.2 },
    plate: (def.plateIdx ?? 0) % plateCount,
    roof: { z: A.bar?.z ?? cab.z0 + 0.6, y: A.bar?.y ?? cab.yt, sx: 1 },
    lightBar: true,
    regions: {
      lampZF: zN + 0.45, lampZR: L / 2 - 0.45, lampY: Math.max(A.head?.y ?? 1, A.tail?.y ?? 1) + 0.2,
      bumperF: { z: zN + 0.25, yMax: (A.head?.y ?? 1) - 0.08, hx: W / 2 },
      bumperR: { z: L / 2 - 0.2, yMax: (A.tail?.y ?? 1) - 0.12, hx: W / 2 },
      ...(A.mirror ? { mirror: { x: A.mirror.x, y: A.mirror.y, z: A.mirror.z } } : {}),
    },
    crush: { front: 0.35, rear: 0.3, side: 0.15, cabX: xs - 0.1, cabZ0: cab.z0, cabZ1: cab.z1, cabY: 4 },
    metrics: {
      length: L, wheelbase: zRa - zFa, frontOverhang: zFa + L / 2, rearOverhang: L / 2 - ax[ax.length - 1].z,
      wheelDia: def.wheelR * 2, trackF: Math.abs(hi.wheels[0].x) * 2, trackR: Math.abs(hi.wheels[2].x) * 2, clearance: 0.3,
      beltRatio: 0.5, roofPeak: 0.5, height: spec.height,
      tris: { hi: triCount(hi.paint) + triCount(hi.misc) + triCount(hi.lights) + triCount(hi.glass) + wheelTris, lo: triCount(lo.paint) + triCount(lo.misc) },
    },
  };
}
