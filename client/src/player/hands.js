// Mains à cinq doigts séparés, repliés au repos. Construites une fois par gabarit pour le côté droit (paume vers la cuisse,
// pouce devant), puis recopiées : poignet à l'origine en x, y et z du squelette de repos. Les quatre doigts se referment ensemble (os GL, GR).
import { MeshBuilder, smooth, lerp } from './mesh.js';
import { BONE, TILE, COL, WRIST_Y, KNUCKLE_Y } from './rig.js';

const { FL, HL, FR, HR, GL, GR } = BONE;
const CACHE = new Map(), MIRROR = []; MIRROR[HR] = HL; MIRROR[FR] = FL; MIRROR[GR] = GL;
const skin = (x, y, z, S) => { S.b0 = HR; if (y > 0.83) { S.b1 = FR; S.w0 = smooth(0.882, 0.85, y); } else { S.b1 = GR; S.w0 = smooth(KNUCKLE_Y - 0.024, KNUCKLE_Y + 0.016, y); } };
// doigt : décalage z, longueur, rayon, départ sous le poignet, replis (métacarpe, milieu, bout), écart latéral
const FINGERS = [[-0.0315, 0.074, 0.0094, 0.086, 0.16, 0.36, 0.24, -0.05], [-0.0105, 0.082, 0.0096, 0.09, 0.2, 0.42, 0.28, -0.01], [0.0105, 0.077, 0.0092, 0.087, 0.26, 0.48, 0.3, 0.03], [0.0305, 0.061, 0.0081, 0.079, 0.32, 0.5, 0.32, 0.09]];

function handMesh(k, q) {
  const key = k.toFixed(3) + q, hit = CACHE.get(key);
  if (hit) return hit;
  const mb = new MeshBuilder(), Y = (d) => WRIST_Y - d * k;
  if (!q) { // de loin : une lame repliée dont les doigts sont découpés dans l'atlas (HANDFAR), et le pouce
    mb.tube([[-0.014, 0.019, 0.026, 0], [0.05, 0.0165, 0.0425, -0.001], [0.092, 0.0125, 0.0435, -0.004], [0.136, 0.0088, 0.0425, -0.015], [0.174, 0.0012, 0.04, -0.036]].reverse().map(([d, rx, rz, dx]) => ({ x: dx * k, y: Y(d), z: 0, rx: rx * k, rf: rz * k, rb: rz * k, n: 2.4, v: Math.min(0.99, (0.176 - d) / 0.19) })), { seg: 6, tile: TILE.HANDFAR, col: COL.SKIN, skin, uv: (u, v, p, o) => { o[0] = 0.5 + p[2] / (0.087 * k); o[1] = v; } });
    mb.sweep([[-0.003, 0.012, -0.018, 0.014], [-0.013, 0.07, -0.056, 0.0125], [-0.021, 0.1, -0.0635, 0.003]].map(([x, d, z, r]) => ({ x: x * k, y: Y(d), z: z * k, rx: r * k, rz: r * k, v: 0.7 })), { seg: 3, tile: TILE.HANDFAR, col: COL.SKIN, skin: [HR], up: [0, 0, 1] });
    CACHE.set(key, mb); return mb;
  }
  const side = (u, r, p) => (p[0] < (r.x || 0) - 0.004 * k ? COL.PALM : COL.SKIN);
  // paume : [distance au poignet, épaisseur int./ext., avant, arrière, décalage x]
  const palm = [[-0.016, 0.0195, 0.025, 0.025, 0], [0.004, 0.0175, 0.026, 0.026, 0], [0.026, 0.0155, 0.034, 0.033, -0.001], [0.052, 0.0155, 0.042, 0.039, -0.002], [0.072, 0.0134, 0.0425, 0.04, -0.0025], [0.086, 0.0082, 0.0405, 0.038, -0.004], [0.093, 0.003, 0.035, 0.033, -0.0075]];
  mb.tube(palm.map(([d, rx, rf, rb, dx], i) => ({ x: dx * k, y: Y(d), z: 0, rx: rx * k, rf: rf * k, rb: rb * k, n: i < 2 ? 2.1 : 2.7, v: 0.5 + 0.48 * (1 - i / 6) })).reverse(), { seg: 12, tile: TILE.HAND, col: side, skin, capBottom: true, uv: (u, v, p, o) => { o[0] = u; o[1] = v; } });
  const seg = 6;
  const finger = (pts, sk, tip) => {
    const base = mb.sweep(pts, { seg, tile: TILE.HAND, col: COL.SKIN, skin: sk, up: [0, 0, 1] });
    const e = pts[pts.length - 1], b = pts[pts.length - 2], l = Math.hypot(e.x - b.x, e.y - b.y, e.z - b.z), n0 = base + (pts.length - 1) * (seg + 1), i0 = mb.idx.length;
    const c = mb.vert(e.x + ((e.x - b.x) / l) * e.rx * 0.6, e.y + ((e.y - b.y) / l) * e.rx * 0.6, e.z + ((e.z - b.z) / l) * e.rx * 0.6, TILE.HAND, 0.5, 0.44, tip, COL.SKIN);
    for (let i = 0; i < seg; i++) mb.idx.push(n0 + i, n0 + i + 1, c);
    mb.orient(i0, n0, 'vol');
  };
  for (const [z0, len, r, d0, a1, a2, a3, sp] of FINGERS) {
    let x = -0.0012 * k, y = Y(d0 - 0.014), z = z0 * k, a = 0; const pts = [{ x, y, z, rx: r * k * 0.95, rz: r * k * 1.04, v: 0.02 }];
    [[0.014, a1 * 0.3, 1.04], [len * 0.44, a1 * 0.7, 0.96], [len * 0.31, a2, 0.9], [len * 0.255, a3, 0.7]].forEach(([l, da, rr], i) => { a += da; x -= Math.sin(a) * l * k; y -= Math.cos(a) * l * k; z += sp * l * k; pts.push({ x, y, z, rx: r * k * rr, rz: r * k * rr * 1.02, v: [0.06, 0.19, 0.31, 0.42][i] }); });
    finger(pts, skin, [GR]);
  }
  // pouce : part de la base de la paume, vers l'avant, légèrement opposé
  finger([[-0.003, 0.02, -0.022, 0.0135, 0], [-0.007, 0.045, -0.041, 0.0135, 0.12], [-0.012, 0.072, -0.055, 0.0115, 0.25], [-0.018, 0.096, -0.0605, 0.0082, 0.4]].map(([x, d, z, r, v]) => ({ x: x * k, y: Y(d), z: z * k, rx: r * k, rz: r * k * 1.05, v })), [HR], [HR]);
  if (CACHE.size > 60) CACHE.clear();
  CACHE.set(key, mb);
  return mb;
}
export function buildHands(mb, M, q) {
  const k = 1.0 * lerp(1.02, 0.9, M.f) * (1 + 0.04 * M.c) * (1 + 0.06 * M.kid), m = handMesh(k, q);
  for (const s of [1, -1]) mb.appendSide(m, s, M.shx + 0.015, MIRROR);
}
