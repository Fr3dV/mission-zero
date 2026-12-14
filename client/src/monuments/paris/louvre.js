// Palais du Louvre, en trois ensembles partageant le même repère (+Z vers l'ouest / Tuileries, +X vers la Seine) :
//  - louvre     : pyramide de verre, pyramidions, bassins, et les deux massifs Richelieu (nord) / Denon (sud) de la cour Napoléon ;
//  - courcarree : la Cour Carrée (pavillon de l'Horloge, colonnade de Perrault), porches traversants sur les quatre côtés ;
//  - carrousel  : arc de triomphe du Carrousel, longues ailes de Rivoli (Rohan, Marsan) et du bord de l'eau (Flore), guichets.
import * as THREE from 'three';
import { P, slab, arcadeShape, Water, fitGround } from '../kit.js';
import { wingR, courtR, pavilionR } from './relief.js';

const FLOORS = [{ h: 9, arch: true, w: 2.7, wh: 4.9, sill: 1.3, lit: 0.5 }, { h: 8.5, w: 2.2, wh: 5, sill: 1.6, lit: 0.45 }, { h: 6.5, w: 1.9, wh: 3, sill: 1.6, lit: 0.3 }];
const WING = { dep: 20, floors: FLOORS, bay: 5.6, roof: 'mansard', roofH: 6.5, roofMat: P.slate, pil: true };
const Z0 = -128, Z1 = 85;            // extrémités est et ouest des massifs de la cour Napoléon
// Façades extérieures calées sur la voirie (repère du Louvre ; celui du Carrousel est décalé de XO = -0,8 en x) : bord du
// trottoir côté Louvre relevé sur le réseau OSM, (z, x). Rue de Rivoli au nord (bâtiment vers +x), Quai François-
// Mitterrand au sud (bâtiment vers -x ; le quai s'infléchit à l'est, z < -108, et à l'ouest, z > 346). Chaque aile
// droite est posée sur une ligne qui ne mord le trottoir en aucun point relevé (voir edgeLine), sa collision
// (demi-épaisseur + 0,3) à 0,4 m du bord : la façade nord suit Rivoli (ailes Richelieu, Rohan), comme le vrai Louvre.
export const RIVOLI = [[-154, -128.6], [-130, -131.4], [-107, -134.3], [-47, -141.4], [0.6, -147.3], [84, -157.1], [143, -163.8], [203, -170.6], [263, -177.3], [316.5, -183.3], [334.4, -185.3], [352.3, -187.3]];
export const QUAI = [[-143, 133.1], [-131, 135.4], [-119, 137.7], [-108, 139.8], [-48, 140.3], [11, 140.9], [83, 141.6], [143, 142.1], [202, 143.4], [262, 144.8], [322, 146.2], [346, 146.6], [357.4, 144.9], [369, 143.2]];
const lerpT = (T, z) => {
  let i = 1; while (i < T.length - 1 && z > T[i][0]) i++;
  const [za, xa] = T[i - 1], [zb, xb] = T[i]; return xa + ((xb - xa) * (z - za)) / (zb - za);
};
/** Droite (z -> x) entre z0 et z1 qui reste du côté du bâtiment (sgn = +1 : bâtiment vers +x) de tous les points relevés. */
export function edgeLine(T, z0, z1, sgn) {
  const a = lerpT(T, z0), b = lerpT(T, z1), at = (z) => a + ((b - a) * (z - z0)) / (z1 - z0);
  let sh = 0; for (const z of [z0, z1, ...T.map((p) => p[0]).filter((z) => z > z0 && z < z1)]) sh = Math.max(sh, sgn * (lerpT(T, z) - at(z)));
  return (z) => at(z) + sgn * sh;
}
/** Bord extrême du trottoir sur [z0, z1] (le plus proche du bâtiment) : pour un pavillon d'équerre. */
export const edgeMost = (T, z0, z1, sgn) => { let e = sgn * -Infinity; for (const z of [z0, z1, ...T.map((p) => p[0]).filter((z) => z > z0 && z < z1)]) e = sgn > 0 ? Math.max(e, lerpT(T, z)) : Math.min(e, lerpT(T, z)); return e; };
const GAP = 0.4;                                        // collision -> bord du trottoir
const axisN = (z0, z1, half) => { const l = edgeLine(RIVOLI, z0, z1, 1); return (z) => l(z) + half + GAP; };
const axisS = (z0, z1, half) => { const l = edgeLine(QUAI, z0, z1, -1); return (z) => l(z) - half - GAP; };
const GALERIE = axisS(85, 320, 10.3);                   // Grande Galerie (Carrousel), dep 20
const ROHAN = axisN(85, 320, 10.3);
// ailes extérieures de la cour Napoléon (dep 18), par tronçons droits [z0, z1, axe(z)] : Richelieu d'un seul tenant le
// long de Rivoli ; Denon en deux tronçons, le quai s'infléchissant à l'est de z = -104
const OUTER = { '-1': [[Z0, Z1, axisN(Z0, Z1, 9.3)]], '1': [[Z0, -104, axisS(Z0, -104, 9.3)], [-104, Z1, axisS(-104, Z1, 9.3)]] };
const outerAt = (sx, z) => { for (const [a, b, f] of OUTER[sx]) if (z >= a && z <= b) return f(z); return NaN; };
// aile droite d'un point à un autre (repère local courant) ; gates : positions des passages en z absolu
function segWing(m, x0, z0, x1, z1, o, gatesZ = [], gw = 9, gh = 9) {
  const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz), zc = (z0 + z1) / 2;
  wingR(m, (x0 + x1) / 2, zc, Math.atan2(-dz, dx), { ...o, len, gates: gatesZ.map((z) => ({ x: (z - zc) * len / dz, w: gw, h: gh })) });
}

// Relief (les trois ensembles) : fitGround — chaque tronçon d'aile, pavillon et porche est calé sur son propre sol
// (le quai descend de ~1,5 m sous la Grande Galerie et la Cour Carrée) ; la cour Napoléon (pyramide, bassins) reste
// au niveau du pied, qui est son sol.
export function buildLouvre(m) {
  const { kit, far } = m, B = fitGround(m);
  // ---- verre : toutes les pyramides dans un seul mesh ----
  const pos = [], uv = [];
  const pyramid = (x, z, base, h, rows) => {
    const a = base / 2, c = [[-a, a], [a, a], [a, -a], [-a, -a]];
    for (let k = 0; k < 4; k++) { const p = c[k], q = c[(k + 1) % 4]; pos.push(x + p[0], 0.3, z + p[1], x + q[0], 0.3, z + q[1], x, h + 0.3, z); uv.push(0, 0, rows, 0, rows / 2, rows); }
    const g = B.fit ? Math.min(0, B.gndRange(x, z, a + 0.25, a + 0.25, 4).min - 0.05) : 0;     // socle jusqu'au pavé
    B.box(P.steel, base + 0.5, 0.35 - g, base + 0.5, x, g, z, 0, { jit: 0 });
    m.collide.box(x, z, a, a, 0, -100, h);
  };
  pyramid(0, 0, 35.4, 21.6, far ? 9 : 18);
  for (const [x, z] of [[41, 0], [-41, 0], [0, -41]]) pyramid(x, z, 8, 4.9, 4);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
  const glass = new THREE.Mesh(g, kit.glassLouvre); glass.name = 'louvre:verre'; glass.renderOrder = 2; glass.castShadow = !far; m.add(glass);
  m.onUpdate((dt, st) => { kit.glassLouvre.emissiveIntensity = st.night * 0.55; });
  if (!far) { B.box(P.stoneL, 33, 0.25, 33, 0, 0.02, 0, 0, { jit: 0 }); B.cyl(P.steel, 1.2, 1.2, 4.5, 0, 0.2, 0, 12); B.cyl(P.steel, 4, 4, 0.3, 0, 4.7, 0, 16); }
  // ---- bassins triangulaires (nord, sud, est) avec jets animés ----
  const A = 17.7, W = new Water();
  for (const k of [1, 2, 3]) B.group(0, 0, 0, k * Math.PI / 2, () => {
    slab(B, P.paveD, [[-A - 1.2, A + 0.8], [A + 1.2, A + 0.8], [0, 2 * A + 2.2]], -0.6, 1.15);   // margelle, jusque sous le pavé (relief)
    slab(B, P.water, [[-A + 0.6, A + 1.6], [A - 0.6, A + 1.6], [0, 2 * A + 1]], 0.5, 0.12, { jit: 0 });
    const c = Math.cos(k * Math.PI / 2), s = Math.sin(k * Math.PI / 2);
    for (const x of [-7, 0, 7]) W.jet(x * c + (A + 5) * s, 0.6, -x * s + (A + 5) * c, 3.2, 0.07);
  });
  if (!far) m.add(W.mesh(kit, 'louvre:eau'));
  // ---- massifs Richelieu (-X) et Denon (+X) : aile sur cour, aile extérieure, ailes transversales (cours intérieures) ----
  const len = Z1 - Z0, zc = (Z0 + Z1) / 2;
  for (const sx of [-1, 1]) {
    const xi = sx * 68, xo = (z) => outerAt(sx, z);
    // passage piéton (côté Rivoli : passage Richelieu ; côté Seine : porte des Lions suggérée)
    const gates = [{ x: -(30 - zc) * 1, w: 9, h: 9 }];
    wingR(m, xi, zc, Math.PI / 2, { ...WING, len, gates }); for (const [a, b, f] of OUTER[sx]) segWing(m, f(b), b, f(a), a, { ...WING, dep: 18 }, [30].filter((z) => z > a && z < b));
    for (const z of [Z0 + 9, -20, Z1 - 9]) wingR(m, (xi + xo(z)) / 2, z, 0, { ...WING, len: Math.abs(xo(z) - xi) - 19, dep: 16, pil: false, chimneys: false });
    pavilionR(B, xi, -20, Math.PI / 2, { w: 30, h: 31 }, m.collide); m.collide.box(xi, -20, 12.8, 15.2);                 // Richelieu / Denon
    for (const z of [Z0 + 4, Z1]) { pavilionR(B, xi, z, Math.PI / 2, {}, m.collide); m.collide.box(xi, z, 12.8, 13.8); }     // Colbert, Turgot / Daru, Mollien
  }
  return { height: 44 };
}

export function buildCourCarree(m) {
  const B = fitGround(m), S = 164, h = S / 2, G = [{ x: 0, w: 10, h: 10 }];
  const r = courtR(m, 0, 0, S, S, { ...WING, gatesN: G, gatesS: G, gatesE: G, gatesW: G });
  // niveau d'une aile (sans relief : 0) à l'abscisse x le long de l'aile : celui du tronçon, ou du porche
  const lv = (w, x) => { for (const [a, b, y] of w.parts) if (x >= a && x <= b) return y; return w.gates[0] || 0; };
  // pavillons d'angle et pavillon de l'Horloge (Sully, côté pyramide = +Z) en deux moitiés de part et d'autre du porche
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) { pavilionR(B, sx * (h - 11), sz * (h - 11), 0, { w: 24, d: 24, h: 28 }, m.collide); m.collide.box(sx * (h - 11), sz * (h - 11), 12.4, 12.4); }
  // pavillon de l'Horloge : posé au niveau du porche de l'aile ouest (+Z), ses deux piles descendent jusqu'au sol
  B.group(0, r.S.gates[0] || 0, 0, 0, () => {
    for (const sx of [-1, 1]) { const g = B.fit ? Math.min(0, B.gndRange(sx * 10.5, h - 10, 4.5, 11, 4).min - 0.1) : 0; B.box(P.stone, 9, 32 - g, 22, sx * 10.5, g, h - 10); }
    B.box(P.stone, 12, 20, 22, 0, 12, h - 10); B.box(P.stoneL, 31.5, 1, 23.4, 0, 32, h - 10);
    B.frustum(P.slate, 30, 22, 16, 10, 11, 0, 33, h - 10); B.frustum(P.slate, 16, 10, 9, 5, 3, 0, 44, h - 10); B.box(P.lead, 9.4, 0.8, 5.4, 0, 47, h - 10);
    for (const s of [1, -1]) B.group(0, 0, h - 10 + s * 11.02, s > 0 ? 0 : Math.PI, () => { B.win(0, 14, 0, 4, 7, { arch: true, lit: 0.9, farMin: 0 }); B.win(0, 25, 0, 2.6, 2.6, { mat: P.gold, farMin: 0 }); for (const x of [-9, 9]) { B.win(x, 13, 0, 2.2, 6); B.win(x, 23, 0, 2, 4); } });
  });
  for (const sx of [-1, 1]) m.collide.box(sx * 10.5, h - 10, 4.6, 11.2);
  // colonnade de Perrault (façade est = -Z) : colonnes jumelées à l'étage, fronton central ; chaque élément au niveau
  // du tronçon de l'aile est qu'il habille (groupe tourné de π : x local = -x de l'aile)
  B.group(0, 0, -h, Math.PI, () => {
    const at = (x) => lv(r.N, -x);
    B.group(0, at(0), 0, 0, () => { B.box(P.stone, 30, 28, 3, 0, -1, 0.5); B.gable(P.deco, P.zinc, 30, 5, 3.4, 0, 27, 0.5); });
    for (let i = 0; i < 14; i++) for (const sx of [-1, 1]) { const x = sx * (19 + i * 4.3); if (x * sx > 70) continue; B.column(x - 0.75, 9.2 + at(x), 1.1, 0.62, 13.6, 'cor'); B.column(x + 0.75, 9.2 + at(x), 1.1, 0.62, 13.6, 'cor'); }
    for (const x of [-12, -7.5, 7.5, 12]) B.column(x, 9.2 + at(x), 2.6, 0.62, 13.6, 'cor');
    if (!B.fit) { B.box(P.stoneL, S, 1.2, 3, 0, 22.8, 0.9); B.box(P.stoneL, S, 0.9, 2.6, 0, 8.4, 0.9); }
    else for (const [a, b] of [[-h, -5], [-5, 5], [5, h]]) { const y = at((a + b) / 2); B.box(P.stoneL, b - a, 1.2, 3, (a + b) / 2, 22.8 + y, 0.9); B.box(P.stoneL, b - a, 0.9, 2.6, (a + b) / 2, 8.4 + y, 0.9); }
  });
  return { height: 48 };
}

export function buildCarrousel(m) {
  const B = fitGround(m), S = P.stone, ZO = -229, XO = -0.8;     // décalage : coordonnées du Louvre -> locales (origine = arc du Carrousel)
  // ---- arc de triomphe du Carrousel (23 × 19 × 7,3 m) ----
  const arches = [{ x: 0, w: 4.6, h: 9 }, { x: -6.9, w: 2.9, h: 6.4 }, { x: 6.9, w: 2.9, h: 6.4 }];
  B.extrude(S, arcadeShape(-11.5, 11.5, 12.2, arches), 7.3, 0, 0, -3.65);
  B.box(P.stoneL, 23.4, 0.6, 7.7, 0, -0.6, 0);                                        // assise de l'arc, sous le pavé (relief)
  B.box(P.stoneL, 24, 0.9, 8.4, 0, 12.2, 0); B.box(P.deco, 23.2, 1.2, 7.6, 0, 13.1, 0); B.box(P.stoneL, 24.6, 0.7, 9, 0, 14.3, 0);
  B.box(S, 21.5, 3.6, 6.4, 0, 15, 0); B.box(P.stoneL, 22.2, 0.5, 7, 0, 18.6, 0);
  B.box(P.stoneD, 7, 1, 4.4, 0, 19.1, 0); B.lump(P.verdigris, 0, 20.1, 0, 6.2, 3.8, 3.4, 6, 3);                      // quadrige
  for (const sx of [-1, 1]) B.statue(P.gold, sx * 4.6, 20.1, 0, 3.4);
  for (const sz of [-1, 1]) for (const x of [-10.2, -3.5, 3.5, 10.2]) {
    B.box(P.stoneL, 1.7, 2.8, 1.7, x, -0.6, sz * 4.4); B.column(x, 2.2, sz * 4.4, 0.42, 9.6, 'cor', { ...P.granite, t: 0.1 });
    B.box(P.stoneL, 1.7, 2.9, 1.9, x, 11.8, sz * 4.3); B.statue(P.stoneL, x, 14.7, sz * 4.4, 3, sz > 0 ? 0 : Math.PI);
    if (B.hi) B.box(P.granite, 2.6, 1.6, 0.2, x * 0.66, 15.9, sz * 3.25, 0, { jit: 0 });
  }
  for (const x of [-10.2, -4.6, 4.6, 10.2]) m.collide.box(x, 0, 1.4, 4.2);
  // ---- ailes ouest : Rivoli (nord, légèrement divergente) et bord de l'eau (sud), guichets du Carrousel ----
  const W2 = { dep: 20, floors: FLOORS, bay: 5.6, roof: 'mansard', roofH: 6.5, roofMat: P.slate, pil: true };
  const seg = (x0, z0, x1, z1, gt) => { const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz); wingR(m, (x0 + x1) / 2 + XO, (z0 + z1) / 2 + ZO, Math.atan2(-dz, dx), { ...W2, len, gates: gt.map((t) => ({ x: (t - 0.5) * len, w: 14, h: 9.5 })) }); };
  // façades extérieures sur le bord des trottoirs (voir RIVOLI, GALERIE) : aile de Rivoli parallèle à la rue
  seg(ROHAN(85), 85, ROHAN(320), 320, [0.36]); seg(GALERIE(85), 85, GALERIE(320), 320, [0.36]);
  // pavillons : Rohan / guichets, Marsan (nord-ouest), Flore (sud-ouest)
  const PZ = [334 - 16.4, 334 + 16.4], xm = edgeMost(RIVOLI, ...PZ, 1) + 13.4 + GAP + XO, xf = edgeMost(QUAI, ...PZ, -1) - 13.4 - GAP + XO;
  pavilionR(B, xm, 334 + ZO, Math.PI / 2, { w: 32, d: 26, h: 31 }, m.collide, [1]); m.collide.box(xm, 334 + ZO, 13.4, 16.4);     // Marsan : façade -z sur Rivoli, sans socle bloquant
  pavilionR(B, xf, 334 + ZO, Math.PI / 2, { w: 32, d: 26, h: 31 }, m.collide, [-1]); m.collide.box(xf, 334 + ZO, 13.4, 16.4);    // Flore : façade +z sur le quai, sans socle bloquant
  return { height: 40 };
}
